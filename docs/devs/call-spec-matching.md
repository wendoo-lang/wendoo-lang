# Call Spec Matching

This document describes how the brain parser matches the argument tiles of a
sensor, actuator or shaper call against the action's call spec
(`packages/core/src/brain/compiler/parser.ts`). The call spec grammar is built
from `seq`, `choice`, `optional`, `repeat`, `bag`, `conditional` and argument
leaves (`packages/core/src/runtime/call-spec.ts`).

## The Combinators

`seq`, `choice`, `optional` and `repeat` keep their plain meaning: all items in
order, exactly one option, zero or one occurrence, and repetitions of the item
within `min` and `max`, each repetition consuming at least one tile. Outside a
bag a `repeat` has no continuation, and its `min` applies where it stands.

An argument declared `required: false` matches as that argument inside an
`optional` does, wherever it stands: in a `seq`, a bag, a choice, a repeat's
item, or as the whole spec.

A `conditional` matches its `then` branch when its condition names a spec that
has consumed a tile earlier in the call (B9, and "Names" below), its `else`
branch otherwise, and with no `else` and the condition unmet it matches with
no tile. A conditional decides its branch where it is matched, and once the
match around it has taken a tile it keeps that branch, whether the branch took
a tile or none, its continuations included, even when the named spec is
matched later: in `bag(named("n", m("A")), seq(m("C"), conditional("n",
repeated(m("B")), repeated(m("D")))))`, `C A D` is legal and the `B` of
`C A B` is turned away. A conditional that is a bag item and takes no tile has
no first match, and B8 asks the branch its condition picks when the bag's
steps end.

## The Bag Rules

- **B1.** A bag's items match in any order. Each item has one first match: a
  contiguous run of tiles that parses as the item parses on its own.
- **B2. Continuation.** After an item's first match, a `repeat` inside it may
  take further repetitions later in the call. A continuation is a contiguous
  run of one or more repetitions of that repeat's item, and it directly follows
  a tile matched by a different item of the same bag: an item does not continue
  right after its own first match or its own continuation. Nothing else of the
  item matches again: an argument outside a repeat is filled once; a `choice`
  outside the continuing repeat keeps the option its first match took; an
  `optional` the first match skipped stays skipped; a `seq` does not start over.
- **B3.** A repeat can continue when the first match went through it (inside
  the options taken and the optionals entered), whether it took repetitions
  there or none, and when it is not inside another repeat's item: inside a
  repetition everything belongs to that one repetition.
- **B4.** A repeat's `min` and `max` bound its total repetitions in the call. A
  tile beyond `max` is not consumed. A total below `min` when the call ends
  makes the call incomplete, unless it has no repetition and lies in an
  untaken option or in an optional whose match consumed no tile.
- **B5.** A `choice` inside a repeat chooses anew at every repetition.
- **B6.** A bag nested in an item obeys these rules itself and keeps its state
  across the outer bag's continuations. Its items make their first matches
  inside the first match of the outer item that holds the bag; an item of the
  nested bag that takes no tile there has no first match, and no continuation
  of the outer item gives it one. One continuation of an outer item that is or
  holds a nested bag is a contiguous run in which the nested bag's items that
  have a first match continue under B2 among themselves: a nested item
  continues directly after a different nested item or after another outer
  item. In `bag(seq(m("S"), bag(repeated(m("A")), repeated(m("B")))), m("Y"))`
  the `B` of `S A Y B` is turned away; with a `seq` in place of the nested bag
  the first match went through the `B` repeat (B3) and `S A Y B` is legal.
- **B7.** A tile these rules turn away is not consumed by the call and is
  reported as an argument word no open call accepts.
- **B8.** An item that can match with no tile is satisfied without one. A bag
  checks its items without a first match where its steps end: the outermost
  bag at the end of the call, a nested bag where its own first match ends, with
  the names recorded at that point. In `bag(bag(seq(m("C"), named("n",
  repeated(m("A")))), conditional("n", m("B"))), m("X"))` the nested bag's
  first match `C` ends with `n` unrecorded, so `C X A` is legal; in the flat
  `bag(seq(m("C"), named("n", repeated(m("A")))), conditional("n", m("B")),
  m("X"))` the conditional is checked at the end of the call, after `A`
  recorded `n`, and the call is incomplete.
  Wherever the rules ask whether a spec can match with no tile (a bag's check
  of its items without a first match when its match ends, a choice falling back
  to an option that takes no tile, a `seq` or bag of such items), these can: an
  `optional`, an argument declared `required: false`, a repeat whose `min` is
  0, a choice with such an option, a `seq` or bag of such items, and a
  `conditional` exactly when the branch its condition picks at that point can:
  its `then` when the name is recorded, else its `else`; with neither it can.
- **B9.** A named spec counts as matched, for a `conditional` that names it,
  only when it consumed a tile.

## Names

A named spec's name is recorded when the spec consumes a tile, as its first
match, a continuation, or a repetition of a repeat inside it. A name recorded
outside every repeat's item is seen by every `conditional` the call matches
after it. A name recorded inside a repeat's item is seen only within the
repetition that recorded it: each repetition matches the item afresh, with
none of the totals, options, branches, first matches or names an earlier
repetition recorded inside the item, and the names a repetition records are
dropped when it ends. A repetition consumes at least one tile, and the repeats
inside it meet their `min` when it ends.

## What an Incomplete Call Consumes

A call whose arguments do not all match consumes the tiles of a partial match
along its spine: the root and, through a `seq`, its items, and through a
`conditional`, the branch its condition picks. Along the spine a `seq` takes
its items in order up to the first one that does not match, and what that
item consumes on the spine; a `repeat` there consumes the repetitions it
takes, below its `min` too, which leaves the call incomplete; a bag there
consumes the first matches and continuations it takes, and leaves the call
incomplete when an item without a first match cannot match with no tile (B8);
any other spec that does not match consumes nothing, an incomplete bag inside
an `optional`, a `choice`, a repeat or a bag item included. Of the partial
matches, the call has those that reach furthest: a complete one where there is
one, and among them the preferred reading ("Which Reading the Grammar Takes").
The call reports the diagnostics of that reading: `ActionCallParseFailure` when
it is incomplete, `ExpectedExpressionInSubExpr` on each lone word whose
parameter does not declare `optionalValue`, and the first tile it leaves as B7
says.

## Lone Parameter Words

A parameter word takes the value right after it when the next tile begins an
operand; otherwise the word is lone. A lone word fills its parameter as a word
with a value does: it is consumed and bound to that argument, and it counts as
a match for a `conditional` that names the parameter. When the parameter
declares `optionalValue`, the lone word completes the argument. When it does
not, the argument is incomplete: the call reports the missing value with
`ExpectedExpressionInSubExpr` on the word, and the tile after the word is left
to the rules as any other tile is. A bare value cannot follow a lone word,
since that value would be the word's own. A word left to its call after an
operator whose operand is missing (N8) takes its value as any word does; with
none after it, it is lone: `move 1 + speed`, with `speed` a parameter of
`move` without `optionalValue`, reports the missing operand and the word's
missing value, two problems each mended by a tile of its own.

## Assignments in Argument Values

An argument value -- a bare value or a parameter's value, of an actuator or a
sensor, inline or head-only -- holds no assignment. An assignment
operator inside one, at any depth of parentheses and inside the value of a
call nested in it, reports `AssignmentInArgumentValue` on the operator's own
tile, at warning severity, and the assignment parses on as it does anywhere,
its target and value included, so the tiles after it belong where they would
without the diagnostic. An assignment there whose target takes no assignment
is one error node of that code over the whole assignment, holding the target
and the value, and reports nothing else. An assignment outside every argument
value -- at the root of a side, in a group at the root, or on a call's
result -- reports nothing. An assignment whose target is itself an error node
(a stray tile, a missing operand) is an assignment node over that target
wherever it stands, and the target is not judged. Outside an argument value
the target's problem is its one report; inside one, the operator tile also
reports `AssignmentInArgumentValue`, as for any assignment node there.

## Typed Bare Values

A bare value fills an anonymous argument whatever its type, except among the
options of a `choice`. The anonymous arguments of a choice are those inside
its options at any depth; one whose tile id names no type, or names the `any`
type (`anon.any`), accepts every type. Among them a bare value is held to the
best of three tiers the choice offers it:

1. **Exact.** The anonymous arguments that accept the value's type.
2. **Converted.** When no anonymous argument of the choice accepts the
   value's type, those whose type a registered conversion reaches from the
   value's type, within `MAX_COERCION_PATH_LENGTH` steps, as type checking
   asks the conversion registry.
3. **Any argument.** When the choice has neither, every anonymous argument of
   the choice.

The value fills only an argument of its tier: the first one the ordered
grammar reaches ("Which Reading the Grammar Takes"). A value's tier depends
on its type and on the choice alone, not on what stands before it in the
call: a value of the converted or the third tier is placed wherever it
stands, as one of the exact tier is, and every attempt of the choice over
its options holds each bare value to its tier. When no argument of its tier
can take it -- the argument is filled, or the option that holds it does not
match -- the call is incomplete there, or the value is turned away. A value
with no type is in the third tier. A value of the `any` type is placed by
the same tiers as a value of any other type: an argument of the `any` type
is in its exact tier, an argument a registered conversion from the `any`
type reaches is in its converted tier, and else it is in the third tier. For
a choice inside an option of another choice the outermost choice decides the
tier. A call with several anonymous
arguments fills them in the order its spec matches them: in declaration
order within a `seq` or a `bag`. A continuation of a bag item follows the
option its first match took, so no choice is made there, and a bare value it
takes is held to its tier among the anonymous arguments of the outermost
choice that holds the continued item, as in a first match: in
`bag(choice(repeated(anon(number)), anon(Seat)), optional(mod(X)))`, after
`1 X` a number continues the number repeat and a `Seat` is turned away, its
tier being the `Seat` argument alone.

The parser knows the type of every value, by the typing rule type inference
applies (`valueTypeOf` in `compiler/value-type.ts`): a literal, a variable or
an output tile has its own type, a sensor call its output type, an operator
expression the result type of the overload it resolves to, through a
registered conversion of one operand when no overload takes the operands as
they are (`1 + "s"` is a number, its string converted), except `and` and
`or`, which read each side as true or false: each operand that is not a
boolean converts to a boolean on its own and the boolean overload applies
(`1 and "s"` is a boolean, both operands converted), and an operand of a type
with no conversion to a boolean, such as a struct with none registered, a
value of the `any` type or the nil literal, leaves them unresolved; a value an
accessor reads the type of the field (`$Spot .Spot.x` is a number), an
assignment the type it stores, and a group its expression's type. A value the
parser reports as no expression, such as a group that holds none, has no type,
and neither has an operator expression no overload takes, through a conversion
or without, nor an assignment whose value does not fit its target
(`fitValueToTarget`), nor a sensor call with no output type. The parser knows an
anonymous argument by the type the name its tile id spells resolves to in
the type registry (`number` for `anon.number`; `anonymousArgTypeAtParse` in
`compiler/parser.ts`), where that name names the type of the argument's
parameter tile. The argument is in a value's exact tier when that type is the
value's type, and in its converted tier when a conversion reaches that type
from the value's type. Types are compared, not names: the name of a
constructed type (`List<number:<number>>`) or a name the registry aliases to
a type stands for that type as any other name does. An argument whose name
resolves to no type is in no value's exact or converted tier.

Type checking checks each argument value in the slot the parser gave it and
never moves it (`validateActionCallSlot` in `compiler/inferred-types.ts`).
The nil literal is valid in any slot. Every other value is judged by how it
fits the slot's type, the one rule an assignment's value and the tile picker
read as well (`fitValueToTarget` in `compiler/value-type.ts`). It fits as it
is, with no diagnostic and no conversion, when it has no type, when its type
is the slot's, or when the slot takes every value: a slot whose parameter tile
has the `any` type or the unknown type, in either of its spellings
(`isUnknownType`), an anonymous argument or a named parameter alike. Else a
value a registered conversion turns into the slot's type records that
conversion and reports `DataTypeConverted`. Any other value reports
`DataTypeMismatch`, one of the `any` type or of the unknown type included:
such a value may hold a value of any type at run time, which a typed store
or call would misread. A host lets a value of the `any` type into a typed
target by registering a conversion from the `any` type to the target's type,
which runs, guarded, at run time. In an anonymous slot inside a choice
the mismatch names the types of the anonymous arguments of the outermost
choice that holds the slot, in declaration order, each type once, and no
named parameter's type; elsewhere it names the slot's type. So a value of the
converted tier reports the conversion, and a value of the third tier in a
typed argument reports the mismatch. These values have the failed type
(`kFailedType` in `compiler/value-type.ts`): an error node, an operator
expression no overload takes, an assignment whose value does not fit its
target (`fitValueToTarget`), and an operator, parameter word or assignment
over such a value. Each one's problem is reported by its own diagnostic or by
one below it, and no slot judges it. An operator judges its operands by its
overloads, not by this rule; no overload takes a value of the `any` type, so
an operator over one reports `NoOverloadForBinaryOp` or
`NoOverloadForUnaryOp`.

A choice with one option applies this rule to every anonymous argument
inside that option, at any depth. In
`optional(choice(bag(optional(anon(number)), optional(anon(Seat)))))` a bare
number and a bare `Seat` are matched by type in either order, and a second
number never fills the `Seat` argument. Outside a choice, bare values fill
anonymous arguments in declaration order whatever their types: in
`bag(optional(anon(number)), optional(anon(Seat)))` the first bare value
fills the number argument and the second the `Seat` argument, of either type,
and type checking converts each value or reports the mismatch.

## Which Reading the Grammar Takes

A call spec matches greedily and in declaration order. Where the rules above
allow more than one reading of a sequence -- more than one way of filling
arguments from the same tiles -- the grammar takes one, the preferred reading:
the first in this order, decided at the earliest point where two readings
part.

- **O1. Greedy.** A `repeat` takes a further repetition before it stops; an
  `optional` is entered before it is skipped; an argument declared
  `required: false` takes its tile before it matches with none; a bag takes a
  further step before it stops.
- **O2. Declaration order.** Within a `seq`, the readings of an earlier item
  decide before those of a later one. Among the options of a choice, an
  earlier option comes before a later one where O3 and O4 do not decide. In a
  bag, at each step the first item in declaration order that can take the next
  tile takes it, by its first match or by a continuation, where O4 does not
  decide.
- **O3. A choice takes a tile when it can.** A choice takes an option that
  consumes a tile before one that consumes none.
- **O4. A `min` met before a `min` pending.** A choice takes an option whose
  match leaves every repeat it went through at its `min` before one that
  leaves a `min` pending; a bag step takes the first item that makes such a
  first match or continues before the first item whose first match leaves a
  `min` pending. Only inside a bag item can a match leave a `min` pending
  (B4).
- **O5. Types among the options.** A bare value goes to the first anonymous
  argument of its tier ("Typed Bare Values") that the readings O1 to O4 and
  declaration order reach, wherever it stands in the call. The tier of the
  values an option fills decides nothing between options: an option that
  fills an argument with a value of the converted or the third tier comes
  before a later option as one that fills only arguments of the values' own
  types does.

The order applies to every reading the rules allow, so the preferred reading
of a legal sequence is legal. An accepted call has the binding of the
preferred reading; a call that stops has the binding and the diagnostics of
the preferred reading among those that reach furthest ("What an Incomplete
Call Consumes"). The ordered matcher does not go back into a match that
counted when the reading it took fails further on; "Where Ordered Matching
Stops Short" lists where that makes it refuse a sequence that a later
reading allows, and where it binds a sequence as a later reading. Outside
those features it finds the preferred reading whenever it accepts.

## Nested Calls

A sensor call can stand as an argument value of another call, to any depth
(`docs/specs/inline-action-arguments.md`). The rules above match the tiles of
one call; these rules divide the tiles of a side among the calls open there.

- **N1. Operands.** A tile that begins an operand starts one: a value tile is
  the whole operand; a sensor tile, inline or head-only, opens a call, and the
  operand is that call with every tile it takes; an opening parenthesis opens
  a group (N6). An actuator tile begins no operand.
- **N2. Each call matches alone.** A call takes, from the tiles after its own
  tile, what its spec consumes when those tiles are matched as the arguments
  of one call standing alone, by the rules above, each operand counting as
  one bare value or, directly after a parameter word, as that word's value.
  The tiles matched run to a closing parenthesis or the end of the side, and
  the first tile the match turns away (B7) closes the call.
- **N3. Innermost first.** A tile is offered first to the innermost open
  call. A tile that call does not take closes it and is offered to the next
  open call outward, and so on. A word that an inner and an outer call both
  take binds to the inner one; once the inner call is closed, the same word
  binds to the outer one.
- **N4. Closing is final.** A closed call takes no further tile: a tile after
  it binds to the innermost call that is open.
- **N5. A nested call is one value.** To the call around it, a nested call
  with every tile it takes is one operand: a bare value where that call's
  spec takes one, and directly after a parameter word that word's value. Its
  type, for the rule of typed bare values, is the sensor's output type. An
  incomplete nested call is one operand as a complete one is, and it reports
  as any incomplete call does.
- **N6. Groups.** The parentheses of a side pair as brackets pair: a closing
  parenthesis matches the nearest opening one before it that no earlier
  closing one matches. A group whose opening parenthesis has a match ends
  there and consumes it. The tiles between its expression and that
  parenthesis are its surplus: one problem whatever they hold, reported over
  the surplus with the code N8 gives its first tile at the side's top level
  (`( 1 1 1 )` reports `UnexpectedExpressionAfterExpression` once, over the
  second and third `1`), and not parsed: no call, group or problem inside the
  surplus counts, and no tile in it reaches a call outside the group. A call
  opened inside the group closes there at the latest. The group is one
  operand to the call around it, of its expression's type (of no known type
  when it has a surplus), and the tiles after its closing parenthesis belong
  to the calls open outside it.
- **N7. A group with no matching closing parenthesis.** A tile inside such a
  group that no call opened in the group takes, and that does not continue the
  group's expression, ends the group: the group reports `ExpectedClosingParen`
  from its opening parenthesis to that tile, and the tile is offered to the
  calls open outside the group (in `collect ( 1 1` the second `1` is
  `collect`'s). A word directly after the opening parenthesis is a stray tile
  (`UnexpectedTokenKindInExpression`); an operand right after it is the
  group's expression, held by the stray tile, and the group has no known type.
  In a group with no match standing in an argument value, a word there that a
  call tile before it names is left as N8 says instead: the group's expression
  is missing, and the word ends the group and reaches the calls outside (`move
  ( fast`, `fast` being `move`'s). At the group's closing parenthesis or the
  end of the side, an operand -- the group's expression, or the operand of an
  operator inside it -- is missing: nothing is consumed, the missing operand
  reports `ExpectedExpressionInSubExpr` at that position, and a closing
  parenthesis closes the group (`( )` and `( 1 + )` are closed groups).
- **N8. A tile no call takes.** A tile that no open call takes at the side's
  top level ends the side's expression. When it is a shaper the trailing chain
  takes, the chain follows (The Trailing Chain); otherwise it and every tile
  after it to the end of the side are the side's surplus: one problem over it,
  with the code of its first tile. A word reports
  `UnexpectedTokenKindInExpression` (B7), an infix operator
  `UnexpectedOperatorInExpression` and a closing parenthesis
  `UnexpectedControlFlowInExpression`, each a stray tile; an actuator
  `UnexpectedActionCallAfterExpression`; a value-producing shaper, which only
  a chain or an actuator's call leaves untaken, `ValueShaperAfterChain` after
  a chain and `ShaperWithoutSignal` after an actuator's call (Value Shapers);
  a tile that begins an expression, a sensor and a group included,
  `UnexpectedExpressionAfterExpression`. The rules place no tile in the
  surplus, so nothing inside it reports (`1 1 1` reports once over the second
  and third `1`, `1 ( )` the unexpected expression alone, `1 ) + 1` the stray
  parenthesis alone). Where an operand would stand, a tile that begins no
  operand is a stray tile reported by the same codes, a shaper by
  `ShaperWithoutSignal`; when the tile after it begins an operand, its error
  node holds that operand and the expression goes on as if the stray tile were
  absent (`1 + ) 1` reports `UnexpectedControlFlowInExpression` alone), and an
  assignment over it is not judged as a target (`) = 1` reports the stray tile
  alone). In an argument value, outside every group that closes inside it (a
  group with no matching closing parenthesis lets a word end it, N7), a
  parameter word or a modifier where an operand would stand is not consumed
  when a call tile before it in the same group -- held by the same groups that
  close -- has a spec that names it: the operand is missing there, reported by
  `ExpectedExpressionInSubExpr` zero-width, at the word, and the word is
  offered to the open calls as N3 says (`move 1 + fast`, `fast` being
  `move`'s, reports the missing operand alone). Any other word there is a
  stray tile as above (`move 1 + loud`, `loud` named by no call on the side,
  reports the stray word alone; so does a word named only by a call inside a
  group that closed before it). The test reads the side's tiles and their
  pairing, not what the calls have taken: a word left this way that no open
  call takes there is reported where it falls, both when the call that names
  it has taken it already (`beep immediately 1 + immediately`, `beep` taking
  `immediately` once, reports the missing operand and the second word as a
  stray tile) and when that call is closed already (`collect first 1 + also`,
  `first` naming `also` and giving its value back to `collect`, reports the
  missing operand and `also` as a stray tile). A word of a parameter without
  `optionalValue` that no operand follows is a lone word that reports its
  missing value as well (Lone Parameter Words).
- **N9. Value mode.** A call's argument values are arithmetic when the call is
  a sensor or a shaper and ordinary expressions when it is an actuator,
  whichever call encloses it; a group's expression is an ordinary expression.
  A value-producing shaper extends an ordinary expression and ends an
  arithmetic one, as a comparison does (Value Shapers).

Nesting adds no case where ordered matching stops short: where the parser
accepts less on a nested side than these rules allow, a call's own spec has
one of the features listed under "Where Ordered Matching Stops Short".

## Where a Call Stands

A call of one spec matches its own tiles the same way wherever it stands: the
same tiles fill the same arguments, the call is complete or incomplete alike,
and it reports the same diagnostics up to the first tile it leaves. It stands
as an actuator at the head of a DO side; as a sensor at the head of a WHEN
side, inline or head-only; as an inline sensor that is the left operand of an
infix operator, the right operand of one, or the operand of a prefix
operator; inside a group; and as an argument value of another call (Nested
Calls). A bit-producing shaper's call stands only in the trailing chain after
a side's first expression (The Trailing Chain); a value-producing shaper's
call stands right after the operand it reads, wherever an ordinary expression
stands (Value Shapers).

The **head** of a WHEN side is its first primary: the tile at index `i` is the
head when every tile before it is a prefix operator or an opening parenthesis
(`isSideHead` in `compiler/parser.ts`). A sensor is inline unless it declares
`headOnly`; a sensor that declares it is **head-only**, and its tile carries
the WHEN-side placement without the `Inline` flag (`isHeadOnlyTileDef`): the
parser reads its call as it reads any sensor call, an expression primary that
operators and accessors extend, and where it stands is a check of its own, not
grammar. The rule's check (`validateHeadOnlySensors`, beside the placement
check, for the WHEN side in `parseRule` and in
`BrainCompiler.compileRuleBody`) reports `HeadOnlySensorOutOfPosition`, an
error, at the sensor's own tile for each head-only sensor call of the parse,
at any depth, that is not at the head. It reads the parse's call nodes, so a
tile in an unparsed surplus has the surplus's report alone, and the call keeps
its type, so a type problem of the same value is reported too.

Only these differ by place:

- **W1. What ends the call.** At the head of a side, the end of the side;
  inside a group, its closing parenthesis; as an operand or an argument
  value, whatever ends the enclosing expression or call as well; in every
  place, the first tile its spec turns away. In an argument value, an
  argument word that a call tile before it in the same group names, where an
  operand would stand, ends the value, the operand missing (N8).
- **W2. An operator or accessor after the call.** After a call's last argument
  value, an operator that the value's mode (N9) takes extends that value, so
  the call takes the operator and its right operand: an arithmetic operator
  after a sensor's last value; an accessor there belongs to the value as well.
  A comparison or logical operator there, a value-producing shaper, and every
  infix operator and accessor directly after a call's tile, a modifier or a
  lone parameter word, takes the call's result instead. Around a nested sensor
  call, an operator it does not take extends the value of the enclosing call
  when that value's mode takes it: a comparison after a sensor call that is an
  actuator's argument value compares the sensor's result. This holds for every
  sensor call, a head-only sensor at the head of a WHEN side included
  (`WHEN nearest .Piece.size > 1`). An actuator has no result: an infix
  operator or accessor directly after its tile, a modifier or a lone parameter
  word does not parse, and starts the side's surplus (N8: `DO move speed + 1`
  reports `UnexpectedOperatorInExpression` once, over `+ 1`). An accessor
  wraps the expression before it. The accessors and infix operators after an
  operand extend it up to a prefix operator, which begins a further operand,
  or up to the first tile that is neither an accessor nor an infix operator
  that extends it; that tile is left to what encloses the expression.
- **W3. A tile the call turns away.** The tile is offered to the calls and the
  expression around the call (N3). Where nothing takes it, at the head of a
  side, as an operand, and as an argument value of a call that takes no
  further tile, it starts the side's surplus, reported once with the code N8
  gives it. Inside a group with a matching closing parenthesis, the tile
  starts the group's surplus, reported once with the code it has at the head
  (N6). Inside a group with none, the group first reports
  `ExpectedClosingParen` from its opening parenthesis to that tile (N7), and
  the tile is then reported as at the head.
- **W4. Places the language refuses.** An actuator stands only at the head of
  a DO side. At the head of a WHEN side it reports
  `TilePlacementSideMismatch`; as the operand of an operator or inside a
  group, `UnexpectedTokenKindInExpression`; as an argument value of a call,
  directly after a parameter word included,
  `UnexpectedActionCallAfterExpression`. A head-only sensor stands only at
  the head of a WHEN side. On the DO side it reports
  `TilePlacementSideMismatch` and nothing more; anywhere else on a WHEN side
  -- a right operand, the operand of a prefix operator or a group that is not
  at the head, an argument value of any call, directly after a parameter word
  included -- it parses as any sensor call does and reports
  `HeadOnlySensorOutOfPosition` at its tile.

## The Trailing Chain

A side's first expression may be followed by a **trailing chain**: shapers
that read and produce a bit, each transforming the bit of what stands before
it (`docs/specs/shapers.md`). The parser takes the chain at the top of the
side only, after the side's first expression, whatever that expression is
(`parseChain` in `compiler/parser.ts`):

- **C1. What the chain takes.** While the next tile is a shaper that reads and
  produces a bit, the parser reads its call and wraps what stands before it,
  its signal, in a shaper node. `see once cooldown 2` is
  `cooldown(once(see), 2)`: one tree, the first entry of the side's parse,
  whose shaper nodes hold their signal and their own arguments. A shaper node spans
  its signal and its call; its call span (`callSpanOf`) is the shaper's tile
  and its arguments, and an incomplete shaper call reports
  `ActionCallParseFailure` over that span.
- **C2. A shaper's arguments.** They parse by the one call parser, in the
  `arithmetic` value mode a sensor's arguments take (N9), and inside a
  shaper's argument value the shaper's own words are left to it, as a
  sensor's are (N8). A bit shaper begins no operand and is no infix
  operator, so a call or a value before it ends at it: in `timer 2 once`,
  `timer` takes `2`.
- **C3. After the chain.** Every further tile is the side's surplus, as after
  any expression, with the code N8 gives its first tile.
- **C4. A shaper anywhere else.** Where an operand would stand (at the start
  of a side or a group, after a prefix or infix operator, in an argument
  value) it is a stray tile reporting `ShaperWithoutSignal`: nothing stands
  before it to read. A bit-producing shaper after a group's expression starts
  the group's surplus, which reports `ShaperOutsideChain`; a value-producing
  shaper after the chain starts the side's surplus, which reports
  `ValueShaperAfterChain` (Value Shapers). All are warnings, as a stray tile's
  and a surplus's codes are, and the rule compiles with what is left.
- **C5. On a DO side.** The parser takes the chain there too, after an
  actuator's call included; the placement check reports each bit-producing
  shaper (`TilePlacementSideMismatch`, an error), and no other diagnostic
  reports a shaper of the chain.
- **C6. The WHEN result.** The chain types as Boolean and the rule gates on
  its last bit; the WHEN result is its signal's (`chainSignalOf` in
  `compiler/when-result.ts`), and DO reads the signal's value when the
  signal's bit was true, else nothing. A bit-to-bit shaper declares `inverts`
  in its signature when it is true on samples whose bit is false (core's
  `invert`). A chain holding one anywhere gives no WHEN result:
  `whenExprResultType` answers none for it, so the editor's check and the
  build report a tile needing the WHEN result (`TileWhenResultUnavailable`)
  on that rule's DO side and in the rules under it that read the result, and
  the picker does not offer it there.

With the end open, a shaper call keeps an attempt by E1 as any call does: a
lone parameter word or a missing operand at the end of a shaper's arguments
waits for the tile placed after it, and a shaper the chain does not take is
the side's surplus, as with the end closed.

## Value Shapers

A shaper that produces a value transforms a value in place
(`docs/specs/shapers.md`): it reads the operand directly before it, and its
output stands where that operand stood, for an operator, an argument slot or
the WHEN side to read. A bit reader (`count`) and a value reader (`smoothed`,
`threshold`) stand alike.

- **V1. Binding.** In an ordinary expression a value-producing shaper binds
  postfix to the operand directly before it, as an accessor does, tighter
  than any operator, and wraps it in a shaper node: `a < b smoothed` is
  `a < smoothed(b)`, `not a smoothed` is `not smoothed(a)`, and
  `( a + b ) smoothed` reads the group. Shapers stack, each reading the one
  before it: `a smoothed threshold` is `threshold(smoothed(a))`. The node
  spans its operand, a group's opening parenthesis included, and its call;
  its call span is its own tile and arguments (`parseInfixTail` in
  `compiler/parser.ts`).
- **V2. After an argument value.** An argument value of a sensor or a shaper
  is arithmetic (N9), and a value-producing shaper ends it as a comparison
  does, closing every call whose value it ends; the shaper then reads the
  outermost of those calls: `sensor 5 smoothed` is `smoothed(sensor(5))`, and
  `sensor sensor 5 smoothed` smooths the outer call. Inside parentheses an
  ordinary expression stands, so `sensor ( 5 smoothed )` smooths the 5. An
  actuator's argument values are ordinary expressions, so in
  `set-brightness a smoothed` the shaper reads `a`.
- **V3. Its arguments** parse by the one call parser in the `arithmetic` mode,
  as a chain shaper's do (C2); a word is left to the innermost call that
  names it (N8).
- **V4. Beside the chain.** The trailing chain is bit-only and follows
  whatever the side's first expression is, a value shaper in it included:
  `a smoothed once`, `a < b smoothed once`. A value-producing shaper after the
  chain is not taken: it starts the side's surplus, which reports
  `ValueShaperAfterChain`.
- **V5. Nothing to read.** Where an operand would stand it is a stray tile
  (C4). Right after an actuator's call (`set-brightness smoothed`) there is no
  value before it either: it starts the side's surplus, which reports
  `ShaperWithoutSignal`.
- **V6. Types.** The shaper's type is its signature's output type. A value
  reader takes its operand as an argument slot takes a value: as it is, by a
  registered conversion (recorded on the operand and reported as
  `DataTypeConverted`), or, for the nil literal, as placed; any other operand
  reports `DataTypeMismatch` on the shaper, which has the failed type. A bit
  reader takes any operand as it is. An operand of the failed type gives the
  shaper the failed type and reports nothing. One function states the rule,
  `typeShaperOperand` in `compiler/value-type.ts`; the reader the parser and
  the picker use (`inferredTypeOf`) and type inference both call it.
- **V7. The WHEN result.** A value shaper is part of the expression a chain
  reads (`chainSignalOf` stops at it; `isChainShaper` in `compiler/types.ts`
  tells a chain's links): a WHEN side whose expression ends in one gives the
  shaper's output type, and DO reads its output.
- **V8. Running.** A value reader is not called when its operand evaluates to
  nothing, tested before any conversion as an argument value is: its result
  is nothing, its arguments do not evaluate, its state is untouched, and an
  asynchronous one does not park. A bit reader is always called with its
  operand's bit, nothing reading as false. A call whose argument evaluates to
  nothing is not made, and a value shaper's result is then nothing. The call
  goes through the one action dispatch (`ExprCompiler.visitShaper`).
- **V9. Presence.** A bare presence-gated sensor's bit is its presence, so a 0
  counts. A value reader whose output is not Boolean passes that presence on
  (`radio smoothed` fires on a smoothed 0); a Boolean output gates on
  truthiness, as does whatever follows it; a bit reader makes its bit of the
  presence, and its number gates on truthiness (`see food count` does not fire
  at a count of 0). One predicate answers it (`bitIsPresence` in
  `compiler/rule-compiler.ts`), read by the rule's gate, the chain's first bit
  and a bit reader's bit.

## Open-End Parsing

A side may be parsed with its end open: its tiles are the start of a side,
and more tiles may follow them (`parseBrainTilesOpenEnd` in
`compiler/parser.ts`). The open end is asked for explicitly and holds for the
whole parse; every other parse has its end closed, as the rules above state.

- **E1. What is kept.** In a call's spec matching, an attempt -- an option of
  a choice, a bag item's first match, a repetition, the item of an
  `optional`, a continuation -- that consumed at least one tile, does not
  count, and stands at the end of the tiles is kept. Such an attempt either
  found the end of the tiles at a required item, or holds a repeat below its
  `min`; in the second case a later tile may raise the repeat or may not.
  Its arguments stay in the call, the call is incomplete, and the call ends
  at the end of the tiles. In `choice(seq(m("A"), m("B")), m("C"))` after
  `A`, the first option is kept and `A` is the call's, where with the end
  closed no option matches and `A` is the side's surplus.
- **E2. What is not kept.** An attempt that consumed no tile is not kept. An
  attempt that fails at a tile fails as with the end closed; a bare value
  outside its tier ("Typed Bare Values") fails at its own first tile. No
  attempt is kept while the call holds a lone word of a parameter without
  `optionalValue` that a tile follows -- in the attempt, in an attempt around
  it, or among the arguments the call took: no tile placed later gives that
  word its value, so each attempt counts or fails as with the end closed. A
  lone word that is the last tile does not stop a keep, since a value placed
  after it mends it. In `choice(seq(p("P"), choice(seq(m("A"), m("B")))),
  seq(pv("P"), m("A")))` after `P A`, the inner option is not kept and the
  second option takes `P A`, as with the end closed. The closing
  parenthesis of a group is not the end of the tiles. The checks at the end
  of a call that fail for want of a tile -- a repeat below its `min`, a bag
  item with no first match that cannot match with no tile -- leave the call
  incomplete, as with the end closed.
- **E3. Nesting.** A call in an argument value keeps an attempt by E1 as any
  call does, and the call around it does not take the tiles that attempt
  holds: in `O I A`, with `I` of the spec above and `O` taking a bare value
  and an optional `A`, the open end gives `A` to `I`, which waits for `B`,
  where with the end closed `I` takes nothing and `A` is `O`'s (N3). A kept
  attempt leaves the parser at the end of the tiles with no stranded word in
  its call, so every attempt of that call around it ends there too and counts
  or is kept: no step of the call moves the parser back. A call in an
  argument value loses its kept match only with the whole value, when an
  attempt of the call around it fails, as with the end closed.
- **E4. Readings.** Where the tiles placed allow a reading that waits for a
  tile and one that is complete, the open end takes the first attempt E1
  keeps, in the order of "Which Reading the Grammar Takes": in
  `choice(seq(m("A"), m("B")), m("A"))` after `A` it keeps the first option,
  waiting for `B`, where with the end closed the second option completes the
  call.

The parse tree carries three facts a reader takes from it, not from the
diagnostics:

- A call node is marked `incomplete` when its arguments do not all match its
  spec, or when it kept an attempt by E1. The parse result reports
  `ActionCallParseFailure` over the call's span for each such node, as it
  reports the diagnostic of an error node. A lone word of a parameter without
  `optionalValue` is its own problem and does not mark the call.
- The expression of a group with no matching closing parenthesis that ended
  at a tile its expression does not take, before the end of the tiles, is
  marked `unclosedAtTile`, whatever group marker the expression holds: no
  tile placed after the side closes that group. A group that ended at the end
  of the tiles is not marked.
- The side's surplus holds a value its tier turned away: where the surplus
  starts with a bare value an anonymous argument's tier turned away in the
  parse ("Typed Bare Values") and that value runs to the end of the tiles,
  the surplus node holds the value (its `expr`) and is marked `turnedAway`;
  its span starts where the value's tiles start, its groups' opening
  parentheses included. A value that does not run to the end is closed and
  the node holds nothing, as the parse with its end closed never holds one.
  Where more than one call turned the value away at that tile, under another
  stop or value mode, the parses that reach the end are the same tree, and
  the node holds the one remembered last. The node is one problem, which a
  trial of the value reports (the trial says the value is not taken); the
  parse reports for it exactly what the parse with its end closed reports for
  that surplus, its own diagnostic, and nothing from inside the value. Tiles
  placed after it can leave the side clean: a tile that reads the value
  (an accessor of its type, or an infix operator that takes it, through a
  registered conversion too) and makes of it a value an argument takes,
  after the closing parentheses of groups that hold exactly the value or the
  arguments of a call that is the value.

The open end answers for the tiles placed. Its tree shows a problem
(`showsUnmendableProblem` in `language-service/placement-trial.ts`) when it
holds the side's surplus, an error node other than the missing operand at
the end of the tiles, an assignment inside an argument value, a lone word of
a parameter without `optionalValue` that is not the last tile, a call marked
`incomplete` that ends before the end of the tiles, or a node marked
`unclosedAtTile`. Of these only a surplus that holds a value its tier turned
away can be followed by tiles that leave the side clean, as the third fact
states; the tile picker reads that value off the node.

A trial (`trialPlacement`) parses the tiles before a position with a candidate
tile appended, the end open, and reads the tree: the candidate is an argument
of the call whose argument starts at it -- a word there, a bare value whose
first tile it is, or the value of the parameter word right before it -- in
that argument's slot, and the tree shows a problem or none. A value of a type
for which no tile is at hand is a variable tile of that type
(`trialValueTile`), which the parser reads as one operand of the type, placed
by its tier as "Typed Bare Values" states.

What the open end guarantees:

- **Sound, for the tiles as they stand.** Where the tree shows a problem
  other than a surplus holding a value its tier turned away, no sequence that
  extends the tiles parses clean with the end closed. Where a trial says a
  tile is not taken, no sequence that extends the tiles and that tile parses
  clean with the tile in an argument of the call the trial names (of any call
  where it names none), but where a later tile reads the value the tile
  starts into another value.
- **Complete, except where ordered matching stops short.** Where the tree
  shows no problem, some sequence that extends the tiles parses clean, and
  where a trial says a tile is taken, some such sequence has it in the call
  and slot the trial names; but for three cases, where the open end reads
  the tiles placed and does not search what ordered matching can still do:
  - a spec the ordered matcher completes for no sequence ("Where Ordered
    Matching Stops Short"): `repeated(repeated(m("A")), { min: 2 })`, whose
    call alone shows no problem;
  - a repeat below its `min` inside a bag item whose match went on past it,
    when no other item can match in between:
    `bag(seq(repeated(m("A"), { min: 2 }), m("B")))` after `B` shows no
    problem, and no later tile raises the repeat, where
    `bag(seq(repeated(m("A"), { min: 2 }), m("B")), m("C"))` after `B`
    completes with `C A A`;
  - a nested call whose repeat takes every tile the call around it still
    needs: with `O` and `I` both of the spec
    `repeated(seq(m("A"), anon()), { min: 2 })`, `O A I` shows no problem,
    and `I` takes every `A 1` that follows, so `O` never gets its second
    repetition (a group opened before `I` ends it).

  In these cases a trial may name the slot of a reading no tile completes:
  with `choice(bag(seq(repeated(m("A"), { min: 2 }), m("B"))), seq(m("A"),
  m("B")))`, the trial of `B` after `A` names the first option's `B`, where
  the side `A B` parses clean through the second option.

`packages/core/src/brain/compiler/open-end-parse.spec.ts` checks E1 to E3 and
the call and group facts of the tree case by case,
`packages/core/src/brain/compiler/open-end-turned-away-value.spec.ts` the value
the surplus holds, and
`packages/core/src/brain/language-service/placement-trial.spec.ts` the three
limits as they are. `packages/core/src/brain/language-service/placement-trial-grammar.spec.ts`
holds the open end to the parser with its end closed, on the subjects and
prefixes of the picker comparisons ("The Tile Picker Against the Rules") and
on nested sides: soundness over the extensions those comparisons try (up to
three symbols on nested sides), with no exception, and completeness over the
parser's own reach, a spec the parser completes for no sequence found by
that search and counted, and every question left open on a spec it does
complete counted in a column of its own, which only the specs of the limits
above fill.

## How the Parser Carries Them Out

### The per-occurrence record

Each call keeps one match record (`SpecMatchState`), shared by every
temporary context of that call. A nested or inline call keeps its own. A spec
node occurrence is named by its preorder index in the call spec tree, the root
being 0, so one spec object placed twice in a tree has two records. Per
occurrence the record holds:

| Node          | Recorded value                                      |
| ------------- | --------------------------------------------------- |
| `repeat`      | its total repetitions                               |
| `choice`      | the index of the option taken                       |
| `optional`    | 1 when entered, 0 when skipped                      |
| `conditional` | 1 when its `then` branch was parsed, 0 for `else`   |
| argument      | 1 when filled                                       |
| bag item      | whether its first match is done, and the tile index where its last match ended |

The record also holds, per occurrence of a named spec that consumed a tile,
its name; clearing an occurrence's record clears its name. An occurrence the
match has not gone through has no record.

### Attempts and what they undo

Every alternative is parsed as an attempt (`tryParseWithBacktrack`). An
attempt that counts commits the arguments it parsed to the call, and so does
one the open end keeps (E1 and E2 of "Open-End Parsing"): with the end open,
an attempt that does not count but consumed a tile and stands at the end of
the tiles found the end at a required item or holds a repeat below its `min`
(a spec that fails at a tile leaves the parser at or before that tile, never
at the end of the tiles), and it is kept unless the call holds a lone word of
a parameter without `optionalValue` that a tile follows, which the record
notes where the word is parsed, journaled like every other write; the call
notes that it kept one (`keptAtEnd`). Any other
attempt that fails or does not count restores the parser position, drops the
diagnostics it reported, and undoes every write it made to the record, the
names it recorded included: the record journals each write, and an attempt
reverts the journal to its starting mark.

An argument declared `required: false` is parsed as the same argument
declared required; when it does not match, the parser position and the
diagnostics are restored and it matches with no tile, as the `optional` around
it would.

An attempt runs in one of these kinds:

- `match` counts when it parsed and consumed a tile.
- `bounded` counts as `match` does and also needs every repeat it went through
  to have reached its `min`.
- `matchOrEmpty` counts any successful parse; an `optional` enters its item
  this way, and a `choice` falls back to it when no option consumes a tile.
- `repetition` parses one repetition of a repeat's item afresh: it clears the
  record of the item's subtree first, names included, and needs the bounds
  inside the repetition to hold when it ends.
- `continuation` follows the path the first match recorded and counts when it
  consumed a tile.

An attempt that is undone takes the argument values it parsed with it, and the
next attempt meets the same tiles. Within one side, the parser parses an
argument value, a bare value or a parameter's value, once per tile it starts
at, stop condition and value mode (`parseArgValue`), and replays that parse
when it meets the same three again (the side's tiles, and the pairing of its
parentheses, which the test for an argument word reads, are fixed for the
parser, and so is whether its end is open): the same value with its node ids,
the tile where it ended, and the diagnostics it reported that no node stands
for. The diagnostic of an error node or of an incomplete call node is not
reported while parsing: the parse result derives one for each such node in
the final tree, so an undone attempt and a replay carry it with the node. A
value's type is computed once, when a choice first consults it, and its tier
among the anonymous arguments of a choice once per call. Nothing else a
value's parse reads can differ between the two, so parse time grows linearly
with the depth of nested values, however many alternatives fail after one.

### First match

A bag repeats steps until no item consumes a tile. Each step takes the first
item, in declaration order, that either makes its first match as a `bounded`
attempt or continues. When no item does, and the bag holds a repeat with a
`min` above 0, the step retries first matches as `match` attempts: a first
match that leaves a `min` pending is taken only when no item makes one that
satisfies its bounds. A `choice` prefers its options the same way: a `bounded`
attempt over its options first, a `match` attempt next, and an empty match
last. Each of the three is one attempt over the options, made under the
tiers of the outermost choice: an anonymous argument inside its options, at
any depth, takes a bare value only when it lies in the value's tier ("Typed
Bare Values"), and a choice inside an option matches its own options under
those same tiers. Repeats are greedy: a repeat takes every repetition it can, up to `max`,
and the parser does not backtrack into a match that counted.

Inside a bag item, outside every repetition, a repeat does not check its
`min`; inside a repetition and outside every bag it does.

After its loop the bag fails when an item without a first match cannot match
empty with the names recorded at that point (B8): a `conditional` there asks
the branch its condition picks then.

### Continuation

A continuation of a bag item walks the path its first match recorded: a `seq`
continues one of its items, a `choice` its taken option under the tiers of
the outermost choice that holds it, where an anonymous argument takes a bare
value only when it lies in the value's tier ("Typed Bare Values"), as in a
first match, an `optional` its item
only when entered, a `conditional` the branch it parsed, and a `repeat` takes
further repetitions up to its `max`. A nested bag continues its items that had
their first match, one after another, until none continues: each step takes
the first such item, in declaration order, that continues. An argument does
not continue. A continuation of a bag item, outer or nested, is not tried when
the item's last match ended at the current tile. A nested bag keeps its record
across the outer bag's continuations.

### Names

A named spec's name is recorded at its occurrence when the spec, parsed or
continued, consumed a tile. A `conditional` parses its `then` branch when its
condition names a recorded name, its `else` branch otherwise, and matches
empty when the condition is unmet and it has no `else`. The branch it parsed
is in the record, and a continuation follows that branch whatever names are
recorded later.

A repetition clears the record of the repeat's item, its names included, and
the names recorded inside the item are dropped when the repeat stops, as
"Names" says.

### When bounds are checked

`min` is checked at three points: by a repeat outside every bag item when it
stops, at the end of each repetition over the repeats inside it, and at the
end of the call over every repeat the match went through. An `optional`
entered with no tile counts as skipped for this check. A call whose repeats
fall short reports `ActionCallParseFailure`. `max` is checked as repetitions
are taken: no repetition past it is consumed.

### Incomplete calls

A `seq` stops at its first item that does not match and keeps the arguments
its earlier items committed, and a repeat or bag on the spine commits what it
took before the call fails, so the call consumes what "What an Incomplete Call
Consumes" says; an attempt anywhere else that fails commits nothing.

## Where Ordered Matching Stops Short

The rules order the readings of a sequence ("Which Reading the Grammar
Takes"), and a sequence is legal when any reading allows it. The parser takes
the readings in that order and does not go back into a match that counted, so
where the preferred reading fails further on and a later reading would not, it
accepts less than the rules allow: it refuses a legal sequence, stops before a
tile the rules would consume, or reports an incomplete call the rules
complete. It never accepts a sequence the rules refuse. Where a later reading
takes the tiles the failed one left, it binds them as that later reading.
Both happen only in a call spec with one of these features, and outside them
the parser binds what it accepts as the preferred reading:

- **A repeat inside a repeat's item.** The inner repeat takes every repetition
  it can within one repetition of the outer one, so an outer `min` that the
  same tiles would meet split over more repetitions is not met.
- **A repeat with a `min` of 2 or more whose item matches runs of different
  lengths.** Each repetition takes the match the item makes in order, so the
  tiles can fall into fewer repetitions than the `min` where shorter matches
  would meet it.
- **A tile that can fill more than one argument leaf:** a word placed at two
  leaves, or two anonymous arguments, since a bare value can fill more than
  one: outside a choice an anonymous argument of any type, and in a choice
  every argument of its tier; two anonymous arguments in different
  options of one choice, each option taking exactly one tile, do not count, as
  one match of the choice fills only one of them. The first leaf in matching
  order that accepts the tile takes it, and the parser does not go back to
  leave it to the other: an argument declared `required: false` or an
  `optional` before an item that takes the same tile, a repeat beside an item
  that needs its word, a lone word in the first argument of its parameter where
  another declares `optionalValue`.
- **A conditional whose `then` branch needs a tile, sharing a unit with the
  spec it names, inside which that spec may be left out:** the unit is the
  innermost bag item, `optional`, option of a `choice` or repetition that
  holds both, and a node on the way from it down to the named spec, the named
  spec included, can match with no tile. The parser takes the named spec where
  it can, and the conditional then needs a tile its `else`, or its empty
  match, would not; when it gets none, the whole unit fails, where the rules
  leave the named spec out and keep the unit's earlier tiles.
- **A choice in a bag item whose option holding a repeat can match with no
  tile after another option that can, with a `seq` of two or more items
  between the bag item and the choice:** a choice that matches with no tile
  takes the first option that can, so a later continuation reaches only that
  option's repeats, where the rules leave the option open. Without such a
  `seq` every tile of the item's first match that passes through the choice
  is the choice's own, and a first match takes a tile, so the choice never
  matches with no tile there.
- **A unit the parser tries whole that fails after a leaf it may leave out
  took a tile the unit needs further on, where a later reading takes the
  tile:** the unit is an option of a choice, or the item of an `optional` or
  of a repeat; the leaf lies inside an `optional` or a repeat of the unit, or
  is declared `required: false`, before a leaf of the same tile in a `seq`, or
  beside it in a bag. The first leaf takes the tile, the unit fails for want
  of it, and the parser does not go back into the unit to leave the leaf out.
  When what follows the failed unit -- a later option, or the spec after the
  `optional` skipped or the repeat ended -- takes the tile, the parser binds
  that later reading, where the preferred reading leaves the leaf out and
  keeps the unit: in `choice(seq(optional(m("A")), m("A")), m("A"))`, `A`
  fills the last option's argument, where the rules fill the first option's
  second, and in `choice(seq(anon(number, required: false), anon(number)),
  anon(number))` `1` fills the last option's argument, where the rules fill
  the first option's second.

For a call spec with none of these features the parser accepts exactly what
the rules allow, and binds every call as the preferred reading.

## Conformance

A reference matcher written from these rules lives in
`packages/core/src/brain/compiler/test-only-call-spec-grammar.ts`, a test-only
module that spec files of any package import from
`@wendoo/core/brain/compiler/__test__` (only the package's Node and ESM builds
compile it).
It holds the reference, the tile sequences, the comparison with the parser
(which tile fills which argument, how far the call consumes, and the
diagnostics of the call and of the first tile it turns away), and a generator
of call spec trees. The reference computes every reading the rules allow, in
the order of "Which Reading the Grammar Takes": every reading bounds from above
what the parser may accept, and the first is the preferred reading, whose
binding an accepted call must have. For a call that stops, it gives the
readings that reach furthest, the preferred first, and the parser must stop at
the same tile with that reading's fills and diagnostics. In a call spec with
the last feature of "Where Ordered Matching Stops Short" a call bound as a
later reading is listed as a mismatch of its own kind (`binds-later`) with
the completeness mismatches; anywhere else it fails the comparison. The
reference takes the types of the environment as an input: the type a name
resolves to, of a value or of an anonymous argument, and whether a
registered conversion reaches one type from another, which the comparison
builds from the type and conversion registries, as the tiers ask them.

`packages/core/src/brain/compiler/call-spec-grammar.spec.ts` compares the
parser with the reference over every short tile sequence and a seeded sample
of longer ones for a table of named call specs in core's environment, and for
a table of call specs over struct types, a constructed type and a type alias
in the usage corpus's, where no conversion reaches or leaves a struct type;
`call-spec-grammar-generated.spec.ts` does the same for every call spec tree
up to a size and a seeded sample of larger trees, and
`call-spec-grammar-production.spec.ts` for every action a core environment
registers. Each package that ships other actions runs the same comparison on
the actions it adds, discovered from the catalog:
`apps/ecosim/src/brain/call-spec-grammar.spec.ts` for the ecosim module,
`packages/conformance/src/call-spec-grammar.spec.ts` for the conformance host
profile, and `packages/assistant-bridge/src/testing/call-spec-grammar.spec.ts`
for the fake target module and the user tile bundle it applies
(`userTileBundle`). Each also compares the tile picker on those actions ("The
Tile Picker Against the Rules"), where the test-only grammar module's
`closedValuesExcusing` decides which entries the picker's typing rule
explains: those where it offers nothing after a closed value that fits its
argument by no conversion.
`packages/ts-compiler/src/compiler/call-spec-grammar.spec.ts` checks that a
call spec authored in TypeScript compiles to the tree its author wrote and
that the compiled action, registered as a project compile registers it,
matches as a spec built in core does. `call-spec-grammar-nested.spec.ts` compares the parser with a
reference written from "Nested Calls" on sides whose head call takes sensor
calls as argument values, to three levels, with specs drawn from the
generated trees; `call-spec-grammar-places.spec.ts` checks "Where a Call
Stands". `call-spec-grammar-generated.spec.ts` also draws a seeded sample of
trees whose shapes hold a choice of one option and whose leaves add a bare
boolean and a bare struct value: in core's environment a conversion reaches
a number or a string from a boolean, and none reaches any type from the
struct, so between them the two values reach all three tiers. The parser
accepts and reports only what the rules give, with no exception, and binds
as the preferred reading but in a call spec with the binding feature. Every
case where it accepts less, or binds a later reading, is listed exactly: for the named cases, the generated trees up to a size and the
trees authored in TypeScript, the shortest form of each (a sequence no
shorter mismatch is a prefix of) by cause in the spec file, and every longer
one in a fixture file (`__fixtures__/call-spec-grammar-incompleteness.txt`,
`__fixtures__/call-spec-grammar-generated-incompleteness.txt` and the
ts-compiler package's `src/compiler/__fixtures__/call-spec-grammar-extensions.txt`);
for the larger generated trees and the nested sides, every case in a fixture
file under the features of its specs
(`__fixtures__/call-spec-grammar-generated-incompleteness.txt`,
`__fixtures__/call-spec-grammar-nested-incompleteness.txt`), each fixture
group pinned by its count and hash; a call spec with none of the features
above has no such case. A fixture holds, per group
(a tree, a named case, a side group or an action), its features, the count of
its entries by kind and a hash of its sorted entries, and is compared exactly
both ways; regenerating it writes the full listing beside it, to a path git
ignores.

## The Usage Corpus

The usage corpus holds, in this repository, every way the targets built on
this language use call specs, so that the suites check those uses here. It
is a test-only module,
`packages/core/src/brain/compiler/test-only-call-spec-usage-corpus.ts`,
imported from `@wendoo/core/brain/compiler/__test__` as
`__test__usageCorpus`, which also reads the specs' side notation
(`sideTiles`, `tileOfToken`), and whose module registers beside core's
module one action for each shape of use: wide choices of modifiers, ranged
parameters, a repeated named value that continues after other items, a value
of four types, choices of repeated modifiers with a `min` of 1 beside a
parameter, a required struct value, conditionals that name a modifier or a
choice and whose `else` is another conditional, a conditional item whose
`then` is a parameter declared `required: false`, one-option choices around
bags of typed values, one parameter tile in two named slots of a `seq`, a
parameter with a default of each kind, and required values outside every
`optional`; and a few more actions where the use is words shared between
actions. It registers what those actions take: the value types (number,
string, boolean, buffer, several structs with an accessor per field, an
enum, and an untyped value), a literal and a variable of each, sensors with
struct results, one of them with a writable result, a sensor with outputs,
and a conversion from a struct to buffer. Every sensor is inline but `scan`,
the one with outputs, and `nearest`, which takes a choice of struct values;
those two are head-only.

`packages/core/src/brain/compiler/call-spec-grammar-usage-corpus.spec.ts`
compares the parser with the reference on every corpus action, discovered
from the catalog, over its own alphabet and over values of every corpus type;
its completeness mismatches are listed in
`__fixtures__/call-spec-grammar-usage-corpus-incompleteness.txt` per action
under its features, every one of the one cause the spec states. `packages/core/src/brain/compiler/call-spec-usage-corpus.spec.ts`
holds the corpus's hand-worked rules: the binding and diagnostics of chosen
calls, worked from this page, and, for every kind of bare value -- a
literal, a variable, a sensor's result, an output tile, an accessor, an
operator expression, a group, a converted value and a mismatched one -- in
each choice of the corpus, the argument the parser gives it and what type
checking reports there, and of a struct sensor's result standing as the
value of a corpus action.
`call-spec-grammar-nested-usage-corpus.spec.ts` compares the parser with the
nested reference on sides whose head is a corpus actuator and whose values
hold the corpus's inline struct sensors, and the ts-compiler package's
`call-spec-grammar.spec.ts` authors in TypeScript a twin of every corpus
action the authoring surface writes and checks that it compiles to the
corpus action's spec.

## The Tile Picker Against the Rules

The tile picker (`suggestTiles`) is held to the same rules as the parser. At
the end of a prefix of argument tiles after a call's tile, the rules allow a
tile next when the prefix followed by that tile is viable: some sequence the
rules accept, complete and with no diagnostic, extends it. The picker reads
every fact of matching off a parse of the prefix, and what a call declares
(its words, its arguments' types, `optionalValue`) off its definition.

`.github/instructions/tile-suggestions.instructions.md` states what the picker
offers and withholds, as numbered invariants, and defines the words they use:
the append spine, a complete call, settles, reaches, carries on, a held level,
waits for a reader, a reader, a run, stands as placed, a held value and a word
that ends a call. This section says how each answer follows from the parse, the
trials and the reach, and works the examples. An example on the nested-call
probe or the picker scenarios, the fixtures
`packages/core/src/brain/language-service/__fixtures__/nested-call-probe.ts` and
`packages/core/src/brain/language-service/__fixtures__/picker-scenarios.ts`,
names their tiles, whose headers give every call's spec: `$Outer` holds `n` a
number, `flag` a boolean and `inner` an `Inner`, which holds `m` a number and
`s` a string; `$number` and `$any` are variables of a number and of the `any`
type. Any other example gives the spec of each call it names.

### What the picker reads

- **Readings.** The picker reads a call complete where the parse of a live
  reading does not mark it `incomplete` and no value of it is pending. The live
  readings are the open-end parse ("Open-End Parsing") and the default parse,
  where that one shows no problem and is another tree. A tile that is not an
  argument is offered only in one of those two readings. So an infix operator
  that reads an inner call complete by a shorter option, while the open end
  keeps that call waiting and the outer call's match waits, is withheld: no
  parse gives that reading.
- **Trials.** The picker offers a word, or a value of a type, where the trial
  of that tile, or of a value of that type (`PlacementTrials`, which reads a
  trial as `trialPlacement` does), places it in a call open at the position
  with no problem shown, the value into an argument its type fits, each type by
  its own trial.
- **Problems the parse shows.** It offers no tile where the open-end parse of
  the prefix shows a problem no tile placed after it mends
  (`showsUnmendableProblem`, "Open-End Parsing"; invariant 7 lists them), an
  unclosed group that a further argument of its call follows included. Where
  that parse's surplus holds a value its tier turned away, it reads that value
  as an open value like any other instead ("Held, assigned and placed values",
  rule 1).
- **Head-only sensors.** It offers no tile where the tiles before the position
  hold a head-only sensor call off the head of a WHEN side
  (`headOnlySensorsOffHead`, the function the rule's position check reads), and
  offers a head-only sensor only where the position is the head ("Where a Call
  Stands").
- **Trailing chain.** It offers the bit shapers on a WHEN side where the chain
  ("The Trailing Chain") takes one, by one trial for all of them: the open-end
  parse of the prefix with a bit shaper after it, read whole, shows no problem
  no tile mends, its root is that shaper, no head-only sensor stands off the
  head, and the typing rule below shows no problem in it. The signal stands
  off the append spine in that tree, so all of it is judged closed: nothing
  before a shaper can be finished later. The parser takes a shaper into the
  chain by what it reads and produces, and a call placed last holds no
  argument yet, so the one trial answers for every bit shaper; a provider a
  shaper needs is asked per shaper, and so is whether the run below the trial's
  root holds that shaper; the run is the same whichever bit shaper the trial
  placed. A shaper the run holds already is not offered unless it can repeat.
  A chain's root is a statement root, as an
  actuator's call is: after a shaper's call the picker offers its arguments
  as for a sensor's call, by their trials, the arithmetic operators inside
  its argument values, and further bit shapers, never an operator or an
  accessor over the chain's result. On a DO side a chain offers nothing.
- **Value shapers.** It offers a value shaper where, placed after the prefix,
  the shaper reads the operand before it and its output is usable where that
  operand stood, each shaper by its own trial: the open-end parse of the
  prefix with the shaper after it, read whole, shows no problem no tile mends
  (or holds a value its tier turned away with none inside it), no head-only
  sensor stands off the head, and the typing rule below shows no problem in
  it, the shaper's own operand included. Where a bare value is told apart by
  type the parse depends on the shaper's output type, so the trial is per
  shaper. The shaper's call ends that tree's append spine, and its output is
  judged where the call stands as any value standing there is: taken, carried
  on by an operator, or, a struct, read by accessors to a type that is taken;
  a call that is not complete alone is read as a sensor's call where a value
  starts. No tile is offered because a shaper placed after it would make it
  fit: not a value, an accessor, an operator, a closing parenthesis, an
  argument tile, nor another shaper. A value or call result that waits for a
  reader is offered the shapers that make it usable, where no other reader
  exists too. A side that holds a value shaper is read as any expression: the
  shaper's call stands on the spine as a sensor's call does, and after it the
  picker offers its arguments and what it offers after a value of its output
  type standing there. Nothing is offered after a shaper whose operand it
  cannot read. A shaper is not offered where it ends an incomplete call: placed
  after a value inside a sensor's or a shaper's argument value, which is
  arithmetic, it ends that value (V2), and a call still waiting for a word
  stays incomplete. The gates every other tile's offer asks hold it too: the side, the
  providers, and the WHEN result or the rule above it that it reads. A shaper
  is not offered where the run its trial's call joins holds it already, unless
  it can repeat. Parentheses directly around a shaper do not end its run, so
  `smoothed` is withheld after `( a smoothed )` and offered after
  `( a smoothed + 1 )`. This is the picker's rule alone: the parser, type
  checking and the build take a repeat and report nothing.
- **Problems the typing rule shows.** A placed tile changes only the append
  spine (`buildAppendSpine`): it gives an operator on the spine its right
  operand or operand, an accessor or an argument, or makes the whole side a
  left operand. An operator expression off the prefix's right edge -- a left
  operand, a closed group, an argument value a later word ends -- keeps the
  type it has, and so does an argument value a later tile of its call follows.
  So the picker offers no tile where such an operator expression does not
  resolve over its operands' types, where an infix operator anywhere in the
  prefix has a left operand of a type over which no right operand makes it
  resolve, where one that resolves over its left operand's type with nil alone
  on the right has a right operand other than the nil literal, where such an
  argument value has a type its argument takes neither as it is nor by a
  registered conversion, as the slot check decides in the slot the parser gave
  the value, where a shaper cannot read its operand, which stands before
  the shaper's call and off the spine (V6, `typeShaperOperand`), or where an
  accessor reads a value of a known type other than its struct, as type checking
  reports (`resolveFieldAccess`): the value stands before the accessor, so no
  placed tile changes it.

  A value that declares the unknown type is judged there by that type, as type
  checking judges it: no operator resolves over it except through a registered
  conversion, and a typed argument does not take it. With `tow` an actuator
  taking an optional bare number, a number parameter `reach` and a modifier
  `soft`, `$spot` a struct with a number field and no conversion to a boolean,
  and `$unknown` a variable of the unknown type, nothing is offered after
  `tow reach $spot soft` or `tow $unknown soft`.

### The reach through operators

A value or expression fits a place when it reaches a type the place takes, and
every tile the picker offers is judged by what it leaves reaching. One
function, the reach (`reaches`), answers every question about where an infix
operator's result reaches.

A complete expression of a type `T`, standing whole at a level of the append
spine, reaches a taken type there when it settles there or an operator carries
it on. It settles:

- as an argument's value, an assigned value or the side's expression, where a
  value of `T` is taken there, as it is or by a registered conversion;
- as an infix operator's right operand, where the operator resolves over its
  left operand's type and `T` to a result that reaches where the operator's
  expression stands, through operators that bind no tighter than that operator;
- as a prefix operator's operand, the same through that operator, the operators
  after it binding looser than it;
- inside an unclosed group, where the closed group, a primary, reaches where it
  stands, or, a struct, an accessor the picker offers after it reads a field
  whose type reaches there, through further accessors too: with the probe's
  family `hostOperators`, where `add` takes the enum `Mood` and a number to a
  `Leaf` whose field `txt` is a string, `takeText ( $Mood add 1 ) . txt` is
  offered tile by tile.

Only a closed group or a primary takes an accessor, never an operator
expression outside a group. An infix operator other than assignment carries a
value of `T` on when:

- the picker offers it there: not hidden or deprecated, allowed on the side,
  passed by the provider gate, with an overload that takes `T` exactly as its
  first operand;
- it binds at that level to the whole expression: its precedence reaches the
  level's floor, the level's value mode takes it, it binds no tighter than the
  expression's last operator, and no call open at the expression's end takes it
  into its last argument value;
- over the right type of one of its overloads it gives a type that reaches
  there in turn.

So the precedences along a chain never rise: `1 add 1 lt 1` reads as
`(1 add 1) lt 1`, and in a sensor's argument, outside a group, no comparison
carries a value on. The reach reads overloads and precedences off the operator
table alone, so a host's operators and its overloads of core operators count as
core's do. It takes no step through a value shaper: no tile is offered because
a shaper placed after it would make it fit.

A held level. A call that holds the end of an expression -- its last argument
is a value, or it is incomplete -- keeps every operator that argument value's
level takes: after a sensor's argument value an arithmetic operator binds
inside that argument, never to the expression the sensor ends. The reach holds
that level with a state until the first operator it carries the value on by,
which ends the call, and passes it outward through a right operand and a prefix
operator's operand, the outer expression ending in the same call; a closing
parenthesis ends the call. On the side, a call whose end is an argument value
it owns, or that is incomplete, is taken where it stands only where its result
reaches with that value held, and else its result waits for a reader; whether a
value goes into an open call is asked with the value it ends at held.

With the probe's family `hostOperators`, where the host operator `over` takes a
`Mood` and a number or a boolean to a `Gauge` that only `sub` carries on, to a
number:
after `takeNumber $Mood over flagOf`, with `flagOf` complete alone and
declaring no word, `sub` is offered and a number for `flagOf` is not; by
editing, after `takeNumber $Mood over sizeOfInner $Inner` nothing is.

The walk. The types and precedences are finite: the reach walks the states of
one level -- a type, a bound on the next operator's precedence and the held
level -- breadth first, each once, and settling goes outward only. Its answers
are remembered per question, by the spine level asked at (`ReachMemo`); an
answer to the narrower test of invariant 3, which counts only a level taking a
type held exactly, is not remembered, so it shares no memo with the plain
question.

Where a value starts. The level the value will stand at exists only as a
stand-in, and the reach reads the place's targets there from what the picker
holds for the start (`placedValueAt`, `StandIn`). A value is offered where its
type fits as it is or an operator carries it on from the level it stands at,
its accessors composing over the same test, so a struct is offered for a path
of accessors ending in a type an operator carries on, and each accessor on the
path is offered after it. After `true and`, a struct that equal-to compares
with a struct of its own type is offered, and after `7 equal to` and `not` it
is not, since an equal-to appended after it takes a larger left operand. The
nil literal is offered where a value starts under no prefix operator and an
operator carries the nil type on from there: after `true and`, and in a group
after `7 less than`, `nil equal to nil` makes a boolean.

A sensor where a value starts. A sensor the parse does not read complete alone
fits only where its type reaches as its call ends: where one word placed right
after its tile ends the call, the call ends in that word and holds no level;
else the argument value it opens is held. Either way it fits as it is, as an
operand whose operator's result is carried on, or carried on itself. With
`over`, `numberFast` (which the word `fast` ends) is offered after
`takeNumber $Mood over`, and `sizeOfInner` (complete only with its argument)
is not, but after `takeNumber $Mood over (` it is. A sensor whose ending word a
value must precede is judged as ending in that value, so it is withheld where
only an operator that value would take carries its result on (the limit of
invariant 22).

Accessor paths. One breadth-first walk over types answers, for one way of
fitting (`Fitting`: a target, as an operand or not, under given prefix
operators), whether a type reaches through accessors (`reachThroughAccessors`).
The picker builds each fitting once (`fittingAt`), before the tiles it
classifies, and the walk visits each type once and goes on only from a type
that does not fit (`cheapestReach`), so it costs no more than the types and
accessors reachable from it, cycles included: a struct may hold a field of its
own type, or of a type registered after it (`reserveStructType` and
`finalizeStructType`, `addStructFields` in `runtime/type-system.ts`). The three
places that ask pass it what each has: where a value starts, the fitting of the
start's target and, by `accessorsMayRead`, the offered accessors or none; after
a value, a fitting of each target `acceptedTypesAt` gives and the offered
accessors; and for a value shaper placed at the position (`placedShaperFit`),
a fitting of each target where its call stands and, by `accessorsMayRead`, the
offered accessors or none.

The walk specs ("The Offer Walk") hold the two to agreement: a struct offered
for a path is followed by the path's first accessor, and each accessor on the
path by the next. With the probe's family `deepStruct`, where a
`Husk` holds a `Shell`, which holds an `Outer`: `$Husk` is offered after
`takeInner`, and `takeInner $Husk . shell . outer . inner` is offered tile by
tile; `$Crate`, whose accessors reach a string alone, is not.

### Right operands

An infix operator's right operand is held to one target, read off the
operator's overloads over its left operand's type (invariant 8). The picker
reads the target alike where the operand starts and after a value standing
there.

- After `7 equal to`, a variable of the nil type is taken by the overload with
  nil on the right.
- After `nil equal to (`, a value of an enum type is offered, which `equal to`
  over two values of that enum makes a boolean.
- With `$pair` a struct whose only equal-to overload takes nil on the right,
  only the nil literal, an opening parenthesis and a value of the nil type are
  offered after `$pair equal to` and `true and $pair equal to (`.
- `nil equal to` has overloads with nil, a number, a boolean and a string on
  the right, so a value of each of those types is held to it and a struct to
  none. After `nil equal to` and `nil equal to (`, a struct none of whose
  accessors reaches one of those types and that no operator carries on to one
  is not offered; after `nil equal to neg`, the values `neg` takes to a number
  are, in an argument's group too; after `nil equal to $Outer`, only the
  accessors of `$Outer` reaching one of those types are offered, no infix
  operator and no closing parenthesis.
- For `and` and `or`, a value that is not a boolean and does not convert to one
  is taken where an operator carries it on to one: `true and nil equal to nil`.

### Prefix operators

Where a value starts, a prefix operator is offered by an overload whose result
type a target there holds exactly, never by a conversion. Under no prefix
operator it is offered also where that result type reaches a type a target
holds exactly through infix operators that bind below the prefix operator's own
precedence, the reach counting only a level that takes a type held exactly;
where the value is an argument's whole bare value, the result type must also
stand as placed. After `true and`, `true or (` and `1 less than 1 and`, `neg`
is offered, since `true and neg 1 lt 1` is accepted: a comparison carries its
number on to a boolean. After `takeNumber 1 add`, `not` is not, since its
boolean reaches a number only by a conversion.

### Values waiting for a reader

A complete value or call result of a known type that its place does not take
waits for a reader, and after it the picker offers only its readers, what may
stand before them, and the value shapers that make it usable (invariants 19
and 27). Every other argument tile, and a closing
parenthesis around more than the value, ends the value where it stands, which
type checking then rejects; an infix operator is a reader by what its result
reaches. So an infix operator that ends a call whose result waits is offered
only where it takes as its own left operand the call or the prefix operator
expression over it with no group between them, the operator's result judged by
the reach as after any other left operand: after
`checkInner ( neg sizeOfInner $Inner`, with `checkInner` taking an `Inner`, to
which a boolean converts, and `sizeOfInner` giving a number, a comparison is
offered.

The examples below use these sensors, each taking an optional bare number:
`mark` returns a struct that equal-to compares with a struct of its own type;
`stamp` returns a struct that less-than compares with its own type, yielding a
struct no operator takes; `dial` returns a struct that converts to a number and
that no operator takes. `$pair` is a struct whose only equal-to overload takes
nil on the right.

- After `true and mark`, equal-to reads the result and is offered, and so is a
  bare number for `mark`, since `true and mark 7 equal to mark` reads the
  result: equal-to leaves the sensor's bare value and takes `mark 7` as its
  left operand. After `true and $pair`, equal-to is offered too.
- After `7 equal to mark` and `7 equal to mark 7` nothing reads the result: an
  equal-to appended there takes the whole comparison as its left operand, and
  the operators that bind tighter than equal-to and do take the call do not
  resolve over its struct.
- Nothing reads the result in `true and stamp 7`, where less-than takes the
  call but yields a struct `and` does not take, nor in `true or dial 7`, where
  the operators resolve over the call's struct only through its conversion to a
  number and none is offered after it.
- After `keeps ( neg 1`, with `keeps` a sensor taking a buffer to which a
  boolean converts, the comparisons read `neg 1`.
- After `$number = $anything`, with `$anything` of the `any` type, the
  assignment operator is offered, since `$number = $anything = 1` is accepted.
- After `burst 1`, with the usage corpus's `burst` taking a `Piece`, a `Flash`
  and the parameter `duration`, nothing is offered: no reader makes a number a
  `Piece`.

### Calls whose result waits

A call whose result waits for a reader takes a tile into its arguments only
where the tile leaves the result readable (invariant 22). A word that ends the
call is tried alone, never as a run of tiles. Where a tile placed at the
position would go inside the value the call waits for -- a lone parameter
word's value, or a last value that is unfinished or holds an unclosed group or
an open call -- a word placed at the position would go into the inner call or
the group, so the word is tried after a value standing for that whole value,
from the tile where the value starts: of the parameter's type for a
parameter's value, and for a bare value of some type the call's anonymous
arguments declare or of a type none declares, each type by its own trial. A
complete bare value that waits for a reader is tried the same way; where the
value is settled, the word is tried at the position.

A word keeps the result readable only where a reader reads the result once the
call has ended: a word ended the call, so an operator binds to it whole, and
the result must reach where the call stands with no level held, or, a struct,
an accessor offered after it must reach a type the place takes, through
further accessors too. One function says it (`resultReadOnceEnded`).
`resultStaysReadable` asks it where a word that ends the call is found and no
closed group around the call reads it; `readableValueTypes` asks it once for
the types it gives, where neither a closed group nor the result reaching with
the last value held reads the call. Its trials are those the accessor offer
makes at the call's own end, asked one tile earlier. `readableWith`,
`suggestArgumentsBeforeReader` and the general path read it through
`resultStaysReadable` and `readableValueTypes`; `endsRightAfterTile` and
`accessorsMayRead` judge a sensor tile where a value starts, and a value
shaper's call placed at the position, whose type the reach already holds to a
reader.

The examples stand on the probe, where `takeNumber` takes a number, so the
`Outer` every `outer...` sensor returns waits there for a reader that the
accessor `n` is:

- After `takeNumber outerOf outerOf`, the inner call's accessors, `fast` and a
  number are offered: `fast`, tried after a number standing for the outer
  `outerOf`'s value, ends the outer call. The same holds after
  `takeNumber outerOf ( 1`, where the closing parenthesis and the arithmetic
  operators are offered, and after `takeNumber outerOf sizeOfInner`, where an
  `Inner` and a boolean, which converts to one, are. After
  `takeNumber outerFrom ( 1`, with `outerFrom` declaring no word, nothing is.
- After `takeNumber outerOf`, `fast` and a number are offered, since `n` reads
  the result once `fast` has ended it. By editing, after `takeOuter numberOf`
  and `takeOuter numberOf $Outer` nothing is: `slow` ends `numberOf`, but no
  reader makes its number an `Outer`.
- After `takeNumber outerMaybeInnerFastOrNumber`, with the spec
  `choice(seq(optional Inner, fast), number)`, `fast` and an `Inner` are
  offered and a number is not: a number selects the option with no word. After
  `takeNumber outerMaybeInnerFastOrNumber $Outer`, `inner` is offered and `n`
  is not.
- With `outerMaybeNumberFastOrText`, `choice(seq(optional number, fast),
  string)`, a number goes into its argument and into a group there, and a
  string does not; after `takeNumber outerMaybeNumberFastOrText $Inner`, `m` is
  offered and `s` is not. As the whole content of a group of its own,
  `takeNumber ( outerMaybeNumberFastOrText`, it takes a string, since an
  accessor reads the closed group.
- With `outerMaybeInnerFastOrOuter`, `choice(seq(optional Inner, fast),
  Outer)`, an `Outer` in its argument selects the option with no word as it
  stands, and `inner` is offered after it, since `fast` ends the call after an
  `Inner` standing for the value; `n` is not.
- With `outerMaybeNumberFastOrTextSlowOrFlag`, `choice(seq(optional number,
  fast), seq(string, slow), boolean)`, a number and a string go into a group in
  its argument and `true` does not, though `( true add 1 ) fast . n` would end
  the call and be read: the picker offers no operator that takes a boolean as
  it is to a number. After
  `takeNumber outerMaybeNumberFastOrTextSlowOrFlag ( 1`, no comparison is
  offered, since the boolean it gives leaves no word that ends the call.
- After `7 equal to locate 7`, with `locate` a sensor taking an optional bare
  number and returning a struct whose accessor reads a number, nothing can make
  the result readable, so nothing is offered.

The limit. A struct-valued sensor whose ending word another tile must precede
is offered where its result waits only as the whole content of a group:

- `outerNumberMaybeFast` (a required number beside an optional `fast`) is not
  offered after `takeNumber`, and
  `takeNumber ( outerNumberMaybeFast 1 fast ) . n` is offered tile by tile. On
  a side that holds it bare by editing, nothing is offered after
  `takeNumber outerNumberMaybeFast`, though `1 fast . n` completes the side,
  and after `takeNumber outerNumberMaybeFast 1`, `fast` is.
- A word that starts a sequence ending on a parameter's value goes into a
  waiting call only in a group: after `takeNumber outerMaybeFastSlowAmount`,
  `slow` is not offered, and
  `takeNumber ( outerMaybeFastSlowAmount slow amount 1 ) . n` is offered tile by
  tile.
- No word ends `outerMaybeFastAmount`, `seq(optional fast, amount)`, whose last
  tile is the value of `amount`, which does not declare `optionalValue`: it is
  not offered after `takeNumber`, and nothing is offered after
  `takeNumber outerMaybeFastAmount`.
- A sensor of any type whose result only an operator its argument value would
  take carries on is held to the same limit: with the probe's `over`,
  `numberThenSlow` (a number, then the word `slow`) is not offered after
  `takeNumber $Mood over`, though
  `takeNumber $Mood over numberThenSlow 1 slow sub 1` is accepted, and
  `takeNumber $Mood over ( numberThenSlow 1 slow ) sub 1` is offered tile by
  tile.

### Held, assigned and placed values

Five rules judge a value by everything that decides it, and each reads every
fact of matching off a parse.

1. A value its tier turned away is an open value like any other (invariant
   24). The append spine holds the value the surplus holds as an argument value
   of the innermost open call that no argument holds, from the index where its
   tiles start, its groups' opening parentheses included. What takes a value of
   a type standing for the whole of it is asked where a bare value starts
   there: the reader's trial, a value of that type placed from the held value's
   first tile. Every offer inside a held value rests on a type that trial
   takes.

   A trial whose tiles all go after where the held value starts, and whose
   parse holds a value starting there, placed a tile into the held value: it
   shows the problems the held value's own tree shows of those invariant 7
   lists, never what the first expression shows, which the reader's trial asks.
   Every other trial is read whole, the reader's own included, so a value
   turned away again is a problem there. A closing parenthesis is offered only
   for a group that opens inside the held value: a group that opened before it
   holds the call that turned the value away, and closing it ends that call
   with the value still held, which no tile mends, though the trial of the
   closing parenthesis, read into the held value, shows no problem.

   A held call takes its own words and values as any call whose result waits
   for a reader does: after `holdOuterNumber $Outer outerOf`, the word `fast`,
   a number and the accessor `n` are offered, and
   `holdOuterNumber $Outer outerOf 1 fast . n` is accepted; `outerFrom`, which
   a required number must follow and no word ends, is offered in a group only.
   The calls around the held value take nothing while it stands: their tiles'
   trials show the side's surplus. Nothing is offered inside a held call whose
   result nothing reads once a word has ended it: after
   `holdOuterNumber 1 numberOf` and `holdOuterNumber 1 numberOf $Outer`, no
   reader makes a number an `Outer`. On the usage corpus, after
   `place $Glyph $Piece`, with `place` taking a `Glyph`, `Piece` or `Plan` in
   one choice, a number and position words, the accessors of `Piece` are
   offered; after a second number where the number argument is filled and no
   operator reads a number to another argument's type, nothing is.

2. An assigned value is held by its assignment (invariant 10). The typing rule
   stores a value in the target (`resolveAssignment`), and the assignment's
   result, of the type it stores, settles where the assignment stands. No infix
   operator binds to an assignment whole, so its result settles and is never
   carried on. After `$number = $any =` a value is held to what `$number`
   takes, and the nil literal, which stores the target's type, is not taken
   there; after `$number = $any = $Outer`, `n` is offered and no assignment
   operator. Where no value is taken nothing is offered, as by editing after
   `$number = $Outer =`. An assignment in a group is read as the closed group
   is: as an operand (`$number add ( $number = 1 )`), or, a struct, by an
   accessor (`$number = ( $any = $Outer ) . n`).

3. A value offered for a reader stands as placed (invariant 11). Where a value
   is offered because its type reaches a taken type and does not fit as it is
   -- through accessors, or carried on by an operator -- and it is the whole
   bare value of an argument (through groups), the trial of a value of its own
   type placed where that whole value starts, the trial the bare value's target
   already makes, must show no problem no tile mends, or hold the value its tier
   turned away with no problem inside it. So must every type on an accessor
   path. An operand under an operator has no type of its own to its call and is
   not asked.

   Where one word placed right after a sensor tile ends its call, that word's
   trial reads the call as a value standing as placed (`endsRightAfterTile`,
   `standsAsPlaced`), so a call its tier turns away with no problem inside it
   ends by its word as any call does: with the scenarios' `stow` holding a
   `Piece`, a `Seat` and a number told apart by type, and `pick` giving a
   `Piece` and taking `choice(seq(optional number, earliest), Seat)`, `pick` is
   offered after `stow $Piece`, and `stow $Piece pick earliest . owner` is
   accepted.

   The limit of invariant 11: inside an unclosed group, a struct is not offered
   for its reader where a call outside the group takes the struct itself. After
   `holdOuterNumber ( numberOfOuterNumber $Outer`, with
   `numberOfOuterNumber` a number sensor of `holdOuterNumber`'s spec, a second
   `$Outer` is not offered, though
   `holdOuterNumber ( numberOfOuterNumber $Outer $Outer . n )` is accepted; the
   same side written with the reader's value first,
   `holdOuterNumber ( numberOfOuterNumber $Outer . n $Outer )`, is offered tile
   by tile.

4. A call a word ends is readable only where something reads it once ended
   (invariant 22; "Calls whose result waits" above works it).

5. A variable is offered for the assignment that reads it (invariant 10). So
   `$number =` and `$number = (` offer `$any`, since `$number = $any = 1` and
   `$number = ( $any = 1 )` are accepted, and `$number add (` and
   `$number = neg (` offer it on a DO side; `$number add` and `neg` do not,
   since the assignment would take the larger expression as its target, and no
   WHEN side does.

### Arguments of the any type

An argument of the `any` type, anonymous or named, takes every type, and a
value of the `any` type fits a typed argument only by a registered conversion,
as type checking decides ("Typed Bare Values"). The picker reads such an
argument the same way for its whole value, or the whole value of a group that
is the argument's value: it offers every value as an exact match after the word
of a parameter of the `any` type, and at the start of a bare value when the
argument a value of a type no argument declares goes to there takes every
value, outside the bare argument of a call whose result waits for a reader; a
value standing as such a whole value is complete as placed there. It offers a
value of the `any` type where a typed argument's whole value starts only by a
registered conversion. An operand of an operator inside an argument is matched
by type as it is anywhere else, and a value of the `any` type is no operand: no
overload takes it. Under a prefix operator inside an argument that takes every
value, the operand is offered as under that operator at the root of a side.
"Type Compatibility" in the instructions file states the classes.

### The comparison with the rules

The picker is compared on the call's own words and a bare value of each type
it takes, with three answers per tile: what the picker offers, what the rules
allow, and what the parser takes (some accepted extension parses clean, or,
where the open end takes the tile and none within the bound below does, a
sequence over the call's alphabet a few tiles longer parses clean). For the
rules, a bare value counts only where such a sequence fills it into an argument
that takes its type, itself or by a registered conversion. It is also compared
on completeness: inside an unclosed group the picker offers the closing
parenthesis as invariant 15 states, and the rules read the call complete when
the prefix is accepted.

A legal sequence that extends a viable prefix is longer by at most a bound
read from the spec: every argument's tiles once (two for a parameter that
needs its value), a `choice` or a `conditional` as its largest option or
branch, a repeat as `max(min, 1)` repetitions. Viability is decided over
every extension up to that bound, so a tile reported as not allowed is not
allowed by any longer completion either. A tighter bound serves specs with
many optional items: the rest of one started argument (a lone parameter
word's value), the shortest matches of the remaining items, and for a
repeat its `min` less one further repetitions; the lesser of the two bounds
is used where a comparison asks for it.

`packages/core/src/brain/language-service/tile-suggestions-grammar.spec.ts`
compares the picker on the generated trees, the named call specs and core's
actions, `tile-suggestions-grammar-usage-corpus.spec.ts` on every usage
corpus action over its own values and over a value of every corpus type, and
each package that adds actions runs the same comparison on them beside its
parser comparison.

A difference is classed by which answers agree: the picker alone departs
from the rules and the parser; the picker shares the parser's departure,
which happens only on a spec with a feature listed under "Where Ordered
Matching Stops Short"; or the picker follows the rules where the parser
stops short. Every difference is listed exactly; one that the parser does
not share lies on a limit of the open end ("Open-End Parsing": a spec the
parser completes for no sequence, found by search with the parser, or a
repeat below its `min` in a bag item whose match went on), grouped by that
limit.

The comparison counts a bare value only by its own type or one a registered
conversion reaches, while the picker also refines a struct value by a path of
accessors, each reading the field the one before it gives, to a type taken
there, and by the infix operators that read it (invariants 6, 11 and 19 of
`.github/instructions/tile-suggestions.instructions.md`): it offers a struct
from which a path of accessors reaches a field an argument takes there, and a
value of a type, or a struct with a field on such a path, that an infix
operator carries on to a type the argument takes (the reach). After a value,
struct or not, that ends the prefix and fills an argument of a type that does
not take every value (`takesEveryValue`) and that the value neither is nor
converts to, the picker offers only the value's readers and the value shapers
that make it usable, or nothing, and reads the call incomplete (invariants 19
and 27); after such a value that a later
tile of the call follows, it offers nothing at all (invariant 23). In both
the comparison leaves the value's type to type checking and reads the call's
other arguments open. Those differences lie outside the comparison's model
and are listed exactly apart from the picker's defects.

The test-only grammar module decides each such difference once, by the
parser's fills and `valueFits`, for the usage corpus's suite and for any
package whose actions show it, ecosim's among them: `waitingValueExcusing`
decides the open value from the fills of the open-end parse, the only parse
that places a value ending the tiles of a call that waits for a required
argument (a number as the first of two `Spot` parameter values, `travel
place 1`), and `closedValuesExcusing` decides the closed one. A suite that
excuses an entry this way checks, at its prefix, that the picker offers no
tile but an accessor or an infix operator (`pickerOffers`) and that type
checking of the open-end parse reports the last value as a mismatch
(`waitingValueMismatch`), or that the picker offers no tile
(`pickerOfferCounts`) and that type checking reports the closed value as a
mismatch (`closedValueMismatch`).

### The picker's own suites

`tile-suggestions-sound-by-parse.spec.ts` asks, at the positions of the two
suites above but the grammar suite's limit cases, that every argument tile,
accessor, infix operator and shaper the picker offers is one the parse takes
where it is placed. The parse takes:

- a tile whose own trial shows no problem (a word's trial names a call);
- a tile where the open-end parse with it placed holds the value it makes as a
  value its tier turned away, the picker offers a tile after it, and an
  accessor or infix operator over the held value's type placed after it gives
  a trial that shows no problem;
- a tile where the side with it placed holds a value open at its end (a tile
  placed into a held value, a call a value must follow): its trial holds that
  value with no problem in the value's own tree, the picker offers a tile after
  it, and such a reader gives a trial with no problem placed after a value of
  the held value's type standing for it from where it starts.

The count of that last class is held to a ceiling, the count measured, at the
suites' positions and per population of the offer walk (below); the count of
tiles none of these takes is zero. The spec also holds the parses and trials
one question makes to ceilings.

`tile-suggestions-scenarios.spec.ts` holds that the picker offers every tile of
short readable rules known to compile; "Picker Scenarios" in the instructions
file says what it holds and how to add a rule.

`tile-suggestions-no-silence.spec.ts` asks, at the same positions and on
both sides, that after every tile the picker offers the compiler accepts the
side or the picker offers a tile, walking on past a value its tier turned
away up to four tiles (a walk that places its fourth tile on a side that
holds such a value fails).

### The Offer Walk

`tile-suggestions-live-offers.spec.ts` walks the picker's own offers breadth
first by level, over all heads of a population together, two tiles from each
(three for the value shapers), and remembers the picker's offer at each side. Its
populations (`packages/core/src/brain/language-service/__fixtures__/offer-walk.ts`)
each name in one sentence the defect class they guard:

- Once per family of the nested-call probe, a probe whose calls stand in one
  another's arguments, with a conversion from a core type to a host type:
  struct sensors that a word ends right after their tile, only after a value
  or another word, or not at all, among them sensors whose bare value of one
  type leaves that word reachable and of another does not; struct values one
  to three accessors from a type one of its calls takes and one that reaches
  none; a host's types, overloads of core operators and operators of its
  own, with number sensors that a word ends right after their tile or only
  after a value; and holders that turn a second value of a filled type away,
  with the struct sensors that stand as that held value. Each family is
  walked in an environment of the probe's base calls and that family alone,
  from the empty WHEN side, each probe call and targeted heads that hold the
  opening tiles of a defect class showing more than two tiles from a shorter
  head, over an alphabet: a value tile of each type, the nil literal, every
  operator, both parentheses, the probe structs' accessors, the probe's words,
  and the probe calls a family adds.
- The assignments, in the environment of the base calls, on the DO side, from
  the empty side and from heads that hold an open assignment or a group an
  assignment may open in, over that alphabet, which holds no calls there, with
  variables of a number, an `Outer` and an `Inner` added, so it walks the
  variable of the `any` type offered for the assignment that reads it.
- The value shapers, in the environment of the base calls with core's value
  shapers, `count` (a bit to a number) and `threshold` (a number to a boolean,
  with the words `above` and `below` each taking a number, in either order),
  and four more added: a number to a number with an optional bare number and
  with a required one, and two numbers to an `Outer`, one a word ends right
  after its tile and one a word ends only after a number. It walks from the
  empty WHEN side, a number sensor and a struct sensor taking a value and a
  word, and two actuators taking a number and an `Outer`, over a small
  alphabet: the closing parenthesis, the accessors of `Outer` and `Inner`, the
  words, a number, `true`, an `Outer`, the shapers, `and`, `less than`, `+`
  and the opening parenthesis.
- Core's and the usage corpus's catalog, from both empty sides and each
  action the usage corpus adds alone; core's own actions are reached from
  the empty sides. Core's value shapers are left out of it: the value
  shapers' population walks them. Its alphabet is one tile of each twin
  class of the catalog, tiles the picker cannot tell apart where it offers
  them: a value tile by its kind and type, a modifier by the places the call
  specs name it at, a sensor by its result, placement, writable result,
  capabilities, requirements, outputs, WHEN-result use and call spec, an
  operator by its parse, placement and overloads, and a shaper by its
  signature (what it reads and produces, and whether it inverts), placement,
  `canRepeat`, capabilities, requirements, outputs, WHEN-result use and call
  spec as the parser reads it: without what an argument declares of an empty
  slot (a default or `derived`), units and ranges, and without an argument's
  name unless a `conditional` of the spec refers to it. So `once`, `latch`
  and `toggle` are one class, and `nth`, `sustained`, `linger` and
  `cooldown`, each taking an optional bare number, another. A shaper that
  cannot repeat is told apart from its twins once its run holds it
  (invariant 26), so where the walked member of a class stands in the run
  its twins are offered there and the walk does not place them;
  `tile-suggestions-shaper-repeat.spec.ts` and
  `tile-suggestions-shaper-chain.spec.ts` hold those offers, the consistency
  oracle audits core's bit shapers in chains of one another, and the picker
  scenarios hold them in rules a person writes.

The spec asks of every offer of a population's alphabet that a side the
compiler accepts is found along the picker's offers over that alphabet, but the
tiles a search does not place, within a stated bound. An offer that leads to an
accepted side is not followed by a side that is neither accepted nor offered a
tile, so the property holds every side reached after an offer to no silence;
the heads, which no offer leads to, are held to it on their own, the spec
asking that every walked side the compiler does not accept is offered a tile.

`tile-suggestions-sound-by-parse.spec.ts` judges the offers at the same walked
sides (`judgeArgumentOffers`) as it judges those at the suites' positions: a
tile after which a held value is open at its end is taken by type alone, a
class whose count per population is held to a ceiling, the count measured, and
zero outside the family `heldValue`; the live-offers property asks whether
such an offer leads to an accepted side. The counts of sides and of offers each
of these judges are held to floors a tenth below the counts measured, and the
parses and trials per question to ceilings, the values measured, so a
population cannot shrink by much unseen and a question cannot grow dearer
unseen, and a change that adds or removes a few offers breaks no floor.

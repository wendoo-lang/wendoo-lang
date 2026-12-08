# Call Spec Matching

This document describes how the brain parser matches the argument tiles of a
sensor or actuator call against the action's call spec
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
since that value would be the word's own.

## Assignments in Argument Values

An argument value -- a bare value or a parameter's value, of an actuator or a
sensor, inline or statement-level -- holds no assignment. An assignment
operator inside one, at any depth of parentheses and inside the value of a
call nested in it, reports `AssignmentInArgumentValue` on the operator's own
tile, at warning severity, and the assignment parses on as it does anywhere,
its target and value included, so the tiles after it belong where they would
without the diagnostic. An invalid target there reports its own diagnostic
beside it. An assignment outside every argument value -- at the root of a
side, in a group at the root, or on a call's result -- reports nothing.

## Typed Bare Values

A bare value fills an anonymous argument whatever its type, except among the
options of a `choice`: the value goes to the first option whose anonymous
argument accepts its type, and only when no option's anonymous argument does,
to the first option with an anonymous argument, where type checking converts
the value or reports the mismatch. The anonymous arguments of a choice are
those inside its options at any depth, and one whose tile id names no type,
or names the `any` type (`anon.any`), accepts every type. A value whose type an anonymous argument of the choice
accepts therefore never fills an anonymous argument of another type there,
even when the option that holds the argument of its type does not match: the
call is then incomplete, or the value is turned away. A call with several
anonymous arguments fills them in the order its spec matches them: in
declaration order within a `seq` or a `bag`. A choice inside an option of
another choice obeys the rule of each. A continuation of a bag item follows the
option its first match took, so no choice is made there and no type is
consulted.

The parser knows a value's type before type inference only for a literal, a
variable, a sensor call, or a group around one of these; any other value, such
as `1 + 1`, `( 1 + 1 )` or `$x + 1`, is matched with no type at parse, so it
takes the first option whose anonymous argument the rules above give it. Type
checking then settles a choice's bare value: it moves the value to the option
whose anonymous argument has the value's inferred type, else to the first
option, in declaration order, that a registered conversion reaches, and
reports a mismatch when neither exists (`validateActionCallSlot` in
`compiler/inferred-types.ts`). Type checking holds the `any` type to be no
value's type and reached by no conversion, a departure from the rule above
that `call-spec-usage-corpus.spec.ts` pins: a value in an argument of the
`any` type outside every choice reports a mismatch, and in a choice it moves
out of the `any` option to an option of its type or one a conversion
reaches, else reports a mismatch.

A choice with one option applies this rule to every anonymous argument
inside that option, at any depth. In
`optional(choice(bag(optional(anon(number)), optional(anon(Seat)))))` a bare
number and a bare `Seat` are matched by type in either order, and a second
number never fills the `Seat` argument. Outside a choice, bare values fill
anonymous arguments in declaration order whatever their types: in
`bag(optional(anon(number)), optional(anon(Seat)))` the first bare value
fills the number argument and the second the `Seat` argument, of either type.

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
  earlier option comes before a later one where O3 to O5 do not decide. In a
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
- **O5. Types among the options.** The value goes to the first option whose
  anonymous argument accepts its type, and when none does, to the first option
  with an anonymous argument ("Typed Bare Values"). A choice takes an option
  that puts no bare value into an anonymous argument of another type before
  one that does.

The order applies to every reading the rules allow, so the preferred reading
of a legal sequence is legal. An accepted call has the binding of the
preferred reading; a call that stops has the binding and the diagnostics of
the preferred reading among those that reach furthest ("What an Incomplete
Call Consumes"). The ordered matcher finds the preferred reading whenever it
accepts, and it does not go back to a later reading when the preferred one
fails further on; "Where Ordered Matching Stops Short" lists where that makes
it refuse a sequence that a later reading allows.

## Nested Calls

A sensor call can stand as an argument value of another call, to any depth
(`docs/specs/inline-action-arguments.md`). The rules above match the tiles of
one call; these rules divide the tiles of a side among the calls open there.

- **N1. Operands.** A tile that begins an operand starts one: a value tile is
  the whole operand; a sensor tile opens a call, and the operand is that call
  with every tile it takes; an opening parenthesis opens a group (N6).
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
- **N6. Groups.** A group holds one expression and ends at its closing
  parenthesis, which it consumes. A call opened inside the group closes there
  at the latest. The group is one operand to the call around it, of its
  expression's type, and the tiles after its closing parenthesis belong to
  the calls open outside it.
- **N7. A group that does not close.** A tile inside a group that no call
  opened in the group takes, and that does not continue the group's
  expression, ends the group without its closing parenthesis: the group
  reports `ExpectedClosingParen` from its opening parenthesis to that tile,
  and the tile is offered to the calls open outside the group. A tile that
  begins no operand directly after an opening parenthesis is reported as no
  expression (`UnexpectedTokenKindInExpression` for a word,
  `UnexpectedControlFlowInExpression` for a closing parenthesis,
  `ExpectedExpressionInSubExpr` at the end of the side) and stands as the
  group's expression, of no known type.
- **N8. A tile no call takes.** A tile that no open call takes at the side's
  top level ends the side's expression. It is reported as B7 says, with
  `UnexpectedExpressionAfterExpression`, together with
  `UnexpectedTokenKindInExpression` for a word and
  `UnexpectedControlFlowInExpression` for a closing parenthesis, and the rules
  place no tile after it.
- **N9. Value mode.** A call's argument values are arithmetic when the call
  is a sensor and ordinary expressions when it is an actuator, whichever call
  encloses it; a group's expression is an ordinary expression.

Nesting adds no case where ordered matching stops short: where the parser
accepts less on a nested side than these rules allow, a call's own spec has
one of the features listed under "Where Ordered Matching Stops Short".

## Where a Call Stands

A call of one spec matches its own tiles the same way wherever it stands: the
same tiles fill the same arguments, the call is complete or incomplete alike,
and it reports the same diagnostics up to the first tile it leaves. It stands
as an actuator at the head of a DO side; as a sensor at the head of a WHEN
side, inline or statement-level; as an inline sensor that is the left operand
of an infix operator, the right operand of one, or the operand of a prefix
operator; inside a group; and as an argument value of another call (Nested
Calls). Only these differ by place:

- **W1. What ends the call.** At the head of a side, the end of the side;
  inside a group, its closing parenthesis; as an operand or an argument
  value, whatever ends the enclosing expression or call as well; in every
  place, the first tile its spec turns away.
- **W2. An operator or accessor after the call.** After a call's last
  argument value, an operator that the value's mode (N9) takes extends that
  value, so the call takes the operator and its right operand: an arithmetic
  operator after a sensor's last value; an accessor there belongs to the value
  as well. A comparison or logical operator there, and every infix operator
  and accessor directly after a call's tile, a modifier or a lone parameter
  word, takes the call's result instead. Around a nested sensor call, an
  operator it does not take extends the value of the enclosing call when that
  value's mode takes it: a comparison after a sensor call that is an
  actuator's argument value compares the sensor's result. An actuator has no
  result: an infix operator or accessor directly after its tile, a modifier or
  a lone parameter word does not parse, and starts a second expression with
  no left operand (`DO move speed + 1` reports
  `UnexpectedExpressionAfterExpression` and `UnexpectedOperatorInExpression`
  on `+`). An accessor wraps the expression before it. The accessors and
  infix operators after an operand extend it up to a prefix operator, which
  begins a further operand, or up to the first tile that is neither an
  accessor nor an infix operator that extends it; that tile is left to what
  encloses the expression.
- **W3. A tile the call turns away.** The tile is offered to the calls and
  the expression around the call (N3). Where nothing takes it, at the head of
  a side, as an operand, and as an argument value of a call that takes no
  further tile, it is reported where it stands as N8 says. Inside a group,
  the group first reports `ExpectedClosingParen` from its opening parenthesis
  to that tile (N7), and the tile is then reported as at the head.
- **W4. Places the language refuses.** An actuator stands only at the head of
  a DO side. At the head of a WHEN side it reports
  `TilePlacementSideMismatch`; as the operand of an operator or inside a
  group, `UnexpectedTokenKindInExpression`; as an argument value of a call,
  directly after a parameter word included,
  `UnexpectedActionCallAfterExpression`. A statement-level sensor stands at
  the head of a WHEN side and as a bare value. On the DO side it reports
  `TilePlacementSideMismatch`; directly after a parameter word, where its tile
  starts no value, `UnexpectedActionCallAfterExpression`; and its result takes
  no infix operator: the operator starts a second expression and reports
  `UnexpectedExpressionAfterExpression` and `UnexpectedOperatorInExpression`.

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
attempt that counts commits the arguments it parsed to the call. An attempt
that fails or does not count restores the parser position, drops the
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
when it meets the same three again: the same value with its node ids, the tile
where it ended, and the diagnostics it reported, in order. Nothing else a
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
last. The `bounded` and `match` attempts consult the types of bare values
first, and an outermost choice then makes the same attempt with types not
consulted; it makes its empty match that way too. With types not consulted an
anonymous argument refuses a value of another type when an anonymous
argument of the choice accepts the value's type. Repeats are greedy: a repeat takes every repetition it can, up to `max`,
and the parser does not backtrack into a match that counted.

Inside a bag item, outside every repetition, a repeat does not check its
`min`; inside a repetition and outside every bag it does.

After its loop the bag fails when an item without a first match cannot match
empty with the names recorded at that point (B8): a `conditional` there asks
the branch its condition picks then.

### Continuation

A continuation of a bag item walks the path its first match recorded: a `seq`
continues one of its items, a `choice` its taken option, an `optional` its item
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
complete. It never accepts more, and what it accepts it binds as the preferred
reading. That happens only in a call spec with one of these features:

- **A repeat inside a repeat's item.** The inner repeat takes every repetition
  it can within one repetition of the outer one, so an outer `min` that the
  same tiles would meet split over more repetitions is not met.
- **A repeat with a `min` of 2 or more whose item matches runs of different
  lengths.** Each repetition takes the match the item makes in order, so the
  tiles can fall into fewer repetitions than the `min` where shorter matches
  would meet it.
- **A tile that can fill more than one argument leaf:** a word placed at two
  leaves, or two anonymous arguments, since outside a choice a bare value fills
  an anonymous argument of any type; two anonymous arguments in different
  options of one choice, each option taking exactly one tile, do not count, as
  one match of the choice fills only one of them. The first leaf in matching
  order that accepts the tile takes it, and the parser does not go back to
  leave it to the other: an argument declared `required: false` or an
  `optional` before an item that takes the same tile, a repeat beside an item
  that needs its word, a lone word in the first argument of its parameter where
  another declares `optionalValue`.
- **A choice holding an anonymous argument of a named type that a match of its
  option may leave unfilled or fill again:** one inside an `optional` or a
  `repeat` within the option, or declared `required: false`. The options are
  tried with types consulted first, and an option that matches there without a
  value of another type ends before it, where the rules let that option take
  the value when no anonymous argument of the choice accepts its type.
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

For a call spec with none of these features the parser accepts exactly what
the rules allow.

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
the same tile with that reading's fills and diagnostics.

`packages/core/src/brain/compiler/call-spec-grammar.spec.ts` compares the
parser with the reference over every short tile sequence and a seeded sample
of longer ones for a table of named call specs;
`call-spec-grammar-generated.spec.ts` does the same for every call spec tree
up to a size and a seeded sample of larger trees, and
`call-spec-grammar-production.spec.ts` for every action a core environment
registers. Each package that ships other actions runs the same comparison on
the actions it adds, discovered from the catalog:
`apps/ecosim/src/brain/call-spec-grammar.spec.ts` for the ecosim module,
`packages/conformance/src/call-spec-grammar.spec.ts` for the conformance host
profile, and `packages/assistant-bridge/src/testing/call-spec-grammar.spec.ts`
for the fake target module and the user tile bundle it applies
(`userTileBundle`).
`packages/ts-compiler/src/compiler/call-spec-grammar.spec.ts` checks that a
call spec authored in TypeScript compiles to the tree its author wrote and
that the compiled action, registered as a project compile registers it,
matches as a spec built in core does. `call-spec-grammar-nested.spec.ts` compares the parser with a
reference written from "Nested Calls" on sides whose head call takes sensor
calls as argument values, to three levels, with specs drawn from the
generated trees; `call-spec-grammar-places.spec.ts` checks "Where a Call
Stands". `call-spec-grammar-generated.spec.ts` also draws a seeded sample of
trees whose shapes hold a choice of one option and whose leaves add a bare
boolean and a bare struct value. The parser accepts, binds and reports only
what the rules give, with no exception. Every case where it accepts less is
listed exactly: for the named cases, the generated trees up to a size and the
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
`__test__usageCorpus`, whose module registers beside core's module one
action for each shape of use: wide choices of modifiers, ranged parameters,
a repeated named value that continues after other items, a value of four
types, choices of repeated modifiers with a `min` of 1 beside a parameter,
a required struct value, conditionals that name a modifier or a choice and
whose `else` is another conditional, a conditional item whose `then` is a
parameter declared `required: false`, one-option choices around bags of
typed values, one parameter tile in two named slots of a `seq`, a parameter
with a default of each kind, and required values outside every `optional`;
and a few more actions where the use is words shared between actions. It
registers what those actions take: the value types (number, string,
boolean, buffer, several structs with an accessor per field, an enum, and an
untyped value), a literal and a variable of each, inline sensors with struct
results, one of them with a writable result, a sensor with outputs, and a
conversion from a struct to buffer.

`packages/core/src/brain/compiler/call-spec-grammar-usage-corpus.spec.ts`
compares the parser with the reference on every corpus action, discovered
from the catalog, over its own alphabet and over values of every corpus type;
its completeness mismatches are listed in
`__fixtures__/call-spec-grammar-usage-corpus-incompleteness.txt` per action
under its features, every one of the one cause the spec states. `packages/core/src/brain/compiler/call-spec-usage-corpus.spec.ts`
holds the corpus's hand-worked rules: the binding and diagnostics of chosen
calls, worked from this page, and where type checking settles every kind of
bare value -- a literal, a variable, a sensor's result, an output tile, an
accessor, an operator expression, a group, a converted value and a
mismatched one -- in each choice of the corpus, and of a struct sensor's
result standing as the value of a corpus action.
`call-spec-grammar-nested-usage-corpus.spec.ts` compares the parser with the
nested reference on sides whose head is a corpus actuator and whose values
hold the corpus's inline struct sensors, and the ts-compiler package's
`call-spec-grammar.spec.ts` authors in TypeScript a twin of every corpus
action the authoring surface writes and checks that it compiles to the
corpus action's spec.

## The Tile Picker Against the Rules

The tile picker (`suggestTiles`) is held to the same rules as the parser.
At the end of a prefix of argument tiles after a call's tile, the rules
allow a tile next when the prefix followed by that tile is viable: some
sequence the rules accept, complete and with no diagnostic, extends it. A
bare value counts only where such a sequence fills it into an argument that
takes its type, itself or by a registered conversion. The picker is
compared on the call's own words and a bare value of each type it takes,
with three answers per tile: what the picker offers, what the rules allow,
and what the parser takes (some accepted extension parses clean). It is also
compared on completeness: inside an unclosed group the picker offers the
closing parenthesis exactly when every call there is complete, and the rules
read the call complete when the prefix is accepted.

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
parser comparison. A difference is classed by which answers
agree: the picker alone departs from the rules and the parser; the picker
shares the parser's departure, which happens only on a spec with a feature
listed under "Where Ordered Matching Stops Short"; or the picker follows the
rules where the parser stops short. Every difference is listed exactly, the
picker's own grouped by the rule the picker breaks. The comparison counts a
bare value only by its own type or one a registered conversion reaches, while
the picker also refines a struct value by the accessors that read its fields
(invariants 6 and 11 of `.github/instructions/tile-suggestions.instructions.md`):
it offers a struct one of whose fields an argument takes there, and holds a
struct that fills an argument of another type pending an accessor. Those
differences lie outside the comparison's model and are listed exactly apart
from the picker's defects.

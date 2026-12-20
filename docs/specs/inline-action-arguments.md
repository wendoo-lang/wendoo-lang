---
title: inline action arguments (modifiers, parameters and bare values in expressions)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-11-29
updated: 2026-12-20
---

# Spec: inline action arguments

A core, target-agnostic parser, language-service, and compiler feature: a sensor may
declare arguments -- modifiers, parameters and bare values -- so argument-bearing calls
compose inside value expressions. Parameterized signal sources and shaper arguments are
the motivating consumers; each is specified in its own spec, over this grammar. Some of
its argument rules reach actuator calls as well; Scope names them.

## What an inline call is

Every sensor is an expression primary: operators and accessors can follow its result,
and it never terminates an enclosing expression the way an actuator's call does. An
**inline call** is a sensor together with its arguments. Where a sensor may stand is
its class, which `docs/specs/sensor-composition.md` defines: an inline sensor
(`TilePlacement.Inline`) stands wherever a value of its type is legal, a head-only
sensor at the head of a WHEN side alone. The rules below hold for the calls of both
classes.

- **The full call grammar.** A sensor's call grammar is the core call-spec grammar in
  full (`bag`/`choice`/`optional`/`repeat`/`conditional`, `mod`/`param` leaves and
  anonymous leaves, slot-indexed via `mkCallDef`). A modifier is a word tile, a
  parameter is a word tile followed by a value, and a bare value is a value with no
  word before it, filling an anonymous leaf.
- **Sensors only.** Actuators produce no value and have nothing to embed; they are the
  language's statement-level calls. Output tiles are inline and carry no call grammar,
  so these rules do not reach them.
- **The compiled form is the ordinary call.** A sensor call produces the same sensor
  expression, typing, and action-convention dispatch wherever it stands. No new opcode
  and no VM-contract change.

```
WHEN wave period 2s > 0.5          // an inline call's result as a comparison operand
DO   move speed wave period 2s     // an inline call as a parameter's value
WHEN (wave period 2s) > 0.5        // parentheses close the call explicitly
```

## Grammar and binding

A tile **begins an operand** when it is a literal (the nil, boolean, and enum literals
included), a page tile, a variable, an output, a sensor's tile, an opening parenthesis,
or a prefix operator. No other tile begins an operand: an argument word, an infix
operator, an accessor, a shaper, a closing parenthesis, and an actuator's tile do not,
and neither does the end of the side. The rules below use this definition.

- **Argument words bind to the innermost call.** After an inline call's sensor tile,
  its call spec matches the following tiles greedily, exactly as an actuator's spec
  does. A modifier or parameter word binds to the innermost open call whose spec, at
  its current match position, accepts it; a word the inner spec does not accept closes
  that call and offers itself outward -- to an enclosing call's spec, or, where no spec
  claims it, as the terminator of the enclosing expression. Argument matching is by
  tile identity, so two argument words spelled alike are distinct tiles.
- **Bare values bind to the innermost call.** An anonymous leaf takes the next tile as
  the start of a bare value only when that tile begins an operand. Directly after a
  parameter word no tile starts a bare value: an operand there is the word's value. A
  bare value binds to the innermost open call whose spec, at its current match
  position, has an anonymous leaf that accepts a value; a call whose spec has none
  there is closed by the operand, which offers itself outward -- to an enclosing call's
  spec, or, where no spec claims it, as the start of a second expression, which is a
  parse error. The value's type is not consulted, except among the alternatives of a
  `choice`. There the value goes to an anonymous leaf that accepts its type; when the
  choice has none, to a leaf whose type a registered conversion reaches from the value's
  type, where type checking converts it; and when it has neither, to any anonymous leaf
  of the choice, where type checking reports the mismatch. Of the leaves that qualify
  the value fills the first the grammar reaches, and a value none of them can take --
  the leaf is filled, or its alternative does not match -- leaves the call incomplete or
  is turned away. A call with several anonymous leaves fills them in the order its spec
  matches them: in declaration order within a `seq` or a `bag`.
- **A parameter word takes the next operand, or is lone.** A parameter word takes the
  next operand as its value whenever the next tile begins an operand. The word is
  **lone** when the next tile does not begin an operand or the side ends after the
  word. A bare value therefore cannot follow a lone word, since that value would become
  the word's own; an author places such a value before the word, or closes the word's
  call with parentheses. An argument word after a lone word binds by the
  innermost-first rule: the lone word's call claims it when its spec accepts it, and
  otherwise the argument word closes that call and offers itself outward, so a lone
  word of an inner call leaves an enclosing call's argument word to the enclosing call.
  The rule holds for the parameters of every action call, a sensor's or an actuator's.
  An actuator produces no result, so an infix operator or accessor after an actuator's
  lone word does not parse.
- **A parameter declares whether its value is optional.** A parameter declares it with
  `optionalValue: true` in its own descriptor: the host argument spec and the user-code
  `param(...)` options. Position tells the two optional forms apart: `optional(...)`,
  wrapped around a parameter, lets the whole parameter be left out, and
  `optionalValue`, inside its descriptor, lets its word stand without a value. A lone
  word of a parameter that declares `optionalValue` is a complete argument: it raises
  no diagnostic, and the action runs, telling the lone word from an unplaced parameter
  by its presence slot (see Detecting a lone parameter word). Being required asks for
  a parameter's word and `optionalValue` concerns the value after it, so a required
  parameter may declare `optionalValue`, and its lone word places it: the call has no
  unplaced required argument. A lone word of a parameter that does not declare
  `optionalValue` is an incomplete argument: the parser reports the missing value with
  its standard diagnostic for a missing operand, `ExpectedExpressionInSubExpr`, at that
  diagnostic's warning severity, and the action runs with the parameter's slot
  unfilled, as an unplaced parameter's slot is. The grammar is the same in both cases:
  the parser leaves the tile after a lone word alone.
- **After a call's sensor tile, a modifier, or a lone parameter word no value is
  open.** Directly after the sensor tile, a modifier, or a parameter word, an infix
  operator or accessor takes the call's result and closes the call, even when its spec
  has an optional anonymous leaf not yet filled; after a parameter word it leaves the
  word lone. A prefix operator there starts an operand, since it cannot take a left
  operand: after a parameter word, the word's value, and elsewhere a bare value. A
  prefix operator and an infix operator are distinct tiles, negate and subtract among
  them, so the tile itself decides which rule applies.
- **Closing a call is final.** An inline call is open from its sensor tile until a tile
  binds outside it. Any tile that binds outside an inline call closes that call: an
  enclosing call's argument word, an operand the call has no anonymous leaf for, an
  operator or accessor that takes the call's result as its operand, or a closing
  parenthesis. After an argument value, an arithmetic operator or an accessor extends
  the value instead (see the next bullet), so of the operators only a comparison or
  logical operator closes the call there, taking its result, or the result of the
  outermost sensor call it closes when calls are nested. After a lone parameter word
  there is no argument value to extend, and every infix operator and accessor takes the
  call's result (see the bullet before this one). A closed call does not reopen and
  takes no further arguments; argument words and bare values after it bind to the
  innermost call that is open.
- **Argument values are arithmetic.** An argument value of a sensor call -- a
  parameter's value or a bare value, whatever the sensor's class -- is an arithmetic
  expression: one or more operands, each begun by a tile that begins an operand and
  followed by any postfix accessors, joined by the arithmetic operators add, subtract,
  multiply, divide, and modulo; a parameter whose word is lone has no value. The value
  ends at the first tile that is not part of that expression: a comparison operator, a
  logical operator, a shaper, an argument word or a further operand (each binding by
  the innermost-first rules above), a closing parenthesis, or the end of the side.
  `wave period 1s + 1s` is a wave with a two-second period; `WHEN wave period 2s > 0.5`
  compares the wave's result; `WHEN timeout $delay * 2` waits twice `$delay`.
  Arithmetic on a call's result after an argument value puts the other operand first
  or closes the call with parentheses: `1 + wave period 2s`, or `(wave period 2s) + 1`.
  A comparison or logical operator after the argument value of a nested sensor call ends
  that value and the argument value of every sensor call around it, closing each of
  those calls, and binds in the first enclosing expression that takes it: an actuator's
  argument value, a group, or the side. `DO move speed wave period 2s > 0.5` compares
  `wave`'s result, as the value of `speed`. An actuator's argument values are ordinary
  expressions, comparisons and logic included: an actuator produces no value, so
  nothing after its arguments competes for those tiles.
- **An argument value holds no assignment.** An assignment operator inside an argument
  value -- a bare value or a parameter's value, of a sensor or an actuator, at any depth
  of parentheses, and inside the value of a call nested in it -- is reported on the
  operator's own tile with `AssignmentInArgumentValue`, at warning severity, and the
  picker does not offer the operator there. The assignment parses on as it does
  anywhere, so the rule compiles and runs. An assignment at the root of a side, in a
  group at the root, or on a call's result is in no argument value and reports nothing.
- **Parentheses close a call.** A parenthesized inline call is complete: tiles after
  the closing parenthesis belong to the enclosing expression or call. This is the
  escape hatch when an enclosing call declares an argument word, or has an anonymous
  leaf, that the inner call would otherwise claim: `move speed (wave) period 2s` gives
  `period` to `move`. When an inner and an enclosing call both declare the same
  argument tile, the innermost open call claims it; once the inner call is closed, by
  parentheses or by another of the enclosing call's arguments, the same word binds to
  the enclosing call.
- **An open optional slot takes the next value.** An inline call with an unfilled
  optional anonymous leaf, as an argument value of an enclosing call, takes a further
  bare value meant for the enclosing call, and an inline call whose last tile is a
  parameter word takes it as the word's value; no other reading follows from the rules
  above. The inner call is closed first by filling its leaf or giving its word a value,
  by placing one of the enclosing call's argument words after it, or by parentheses.
- **An actuator's call terminates an adjacent expression.** An actuator starts a primary
  and terminates an adjacent expression (`move forward` is an action call followed by
  its argument, never a multiplication of neighbors). Inline calls do not terminate
  enclosing expressions; their argument words and bare values are claimed by spec
  matching before any termination applies.
- **Completeness gates like any call.** An inline call, like any action call, is
  incomplete while it has unplaced required arguments or a lone word of a parameter
  that does not declare `optionalValue`. The parser reports an incomplete call with
  the standard diagnostics, `ActionCallParseFailure` for unplaced required arguments
  and `ExpectedExpressionInSubExpr` for a missing value, both at warning severity, so
  the rule compiles and runs, dispatching the call with each missing slot unfilled.
  Incompleteness gates the picker: while a call is incomplete, the picker offers no
  tile that would leave it behind (see Picker and suggestions).

```
DO   move speed wave period 2s forward   // forward binds to move and closes wave
DO   move speed wave forward period 2s   // forward closes wave; period goes to move
```

In the next samples `jitter` is an inline number sensor with an optional bare number,
and `spin` is an actuator with a bare speed, an optional bare number of seconds, and
the modifier `left`.

```
WHEN jitter + 1 > 2         // no value is open after jitter: + takes its result
WHEN jitter 3 > 0.5         // 3 is jitter's bare value
DO   move speed jitter 3    // jitter 3 is the value of speed
DO   spin jitter 2          // 2 is jitter's, so spin has no seconds
DO   spin jitter 1 2        // jitter is filled, so 2 is spin's seconds
DO   spin jitter left 2     // left closes jitter, so 2 is spin's seconds
DO   spin (jitter) 2        // parentheses close jitter, so 2 is spin's seconds
```

In the next samples `speed` and `period` declare `optionalValue`.

```
DO   move speed                       // speed is lone at the end of the side
DO   move speed spin 1                // spin is the next action, so speed is lone
DO   move speed jitter                // jitter begins an operand: it is speed's value
WHEN wave period > 0.5                // period is lone, so > takes wave's result
DO   move speed wave period forward   // period is lone; forward closes wave
DO   spin wave period 2               // 2 is period's value, not spin's seconds
```

## Typing

A parameter value or bare value type-checks against its declared slot type exactly as
an actuator's does, conversions included. The inline call's result type is the sensor's
output type, and it feeds operator overload resolution and expected-type checking as
any value's type does. A presence slot holds a boolean or nil; no tile fills it, so
nothing type-checks into it and no conversion applies.

## Detecting a lone parameter word

An action decides what a lone word means -- a flag, a fallback value, or a reason to
stop. To tell a lone word from an unplaced parameter, the action reads a presence slot
beside the value.

- **Two slots.** A parameter that declares `optionalValue` has two slots in its call
  definition: its value slot, and a **presence slot** that holds `true` when the word
  is placed and nil when it is not. The presence slot is a yes-or-no, not a count,
  because the word cannot repeat: a repeated parameter does not declare `optionalValue`
  (see the last bullet). A parameter that does not declare `optionalValue` has its
  value slot alone.
- **Three states.** The action sees the word not placed as a presence of nil and a
  value of nil; the word alone as a presence of `true` and a value of nil; and the word
  with a value as a presence of `true` and a value of what the placed value evaluated
  to. This spec guarantees `true` in the presence slot whenever the word is placed and
  fills the value slot only from a placed value. A placed value that evaluates to nil
  is not a lone word, and whether its call is dispatched is outside this spec.
- **A declared `default` or `derived` says nothing about a lone word.** The platform
  applies no default, and a declared `default` or `derived` says nothing about a lone
  word. Under a lone word the action sees a presence of `true` and an empty value slot
  and decides for itself. `optionalValue` may be declared together with `default` or
  with `derived`.
- **Slot allocation.** The presence slots are appended after every declared slot of the
  call, in the order of their parameters' value slots, and exist only for parameters
  that declare `optionalValue`, so no other action's slot positions, argument buffer,
  or trace lines change. A presence slot has no tile of its own: it records the value
  slot it belongs to. Being appended after the declared slots, it carries no choice
  group, even for a parameter inside a `choice`. A lookup by tile finds the value slot
  and never the presence slot, and every consumer that walks a call definition's slots
  by tile -- the parser's slot map, type validation, the editor's filled-slot
  bookkeeping, argument declarations -- skips presence slots. A second lookup, beside
  the lookup by tile, takes a parameter and returns its presence slot, and fails for a
  parameter that does not declare `optionalValue`.
- **Host actions** read the presence slot at its position in the argument buffer, found
  by that lookup, as they read every slot by its position.
- **User-code actions** read the presence slot as `args.<name>Placed` beside
  `args.<name>` -- `args.speedPlaced` beside `args.speed` -- lowered to a local of its
  own as every slot is. Its type, `true | undefined`, is derived from the declared
  arguments, and the author writes no annotation. When the word is placed it reads
  `true`; when it is not, it reads `undefined`, as every unfilled slot does, so it is
  falsy and `args.speedPlaced === true` holds exactly when the word is placed. A call
  whose other arguments include one whose property name equals `<name>Placed` is a
  descriptor diagnostic.
- **The compiled call.** For a lone word the compiler emits `true` into the presence
  slot and nothing into the value slot; for a word with a value it emits `true` and the
  value; for a parameter that is not placed it emits neither, and both slots hold nil.
  `true` is a constant value, pushed as the compiler pushes any constant value that is
  not a number.
- **The observable trace.** A dispatch line of such an action carries one more value
  for each presence slot, in slot order. The trace format does not change.
- **Conditions.** A lone word is a match of its parameter: a `conditional` whose
  condition names the parameter sees it as matched, as it sees a word with a value.
- **Repeated parameters.** A repeated parameter gathers its values into one list, so a
  lone occurrence among several cannot be told from the others. A repeated parameter
  does not declare `optionalValue`: declaring it on a parameter inside a `repeat` is a
  registration error.

## Enforcement

The grammar rules are compile-time validations, and the picker agrees with the
compiler:

- The parser reports incomplete or malformed inline calls with the standard structured
  action-call diagnostics, surfaced like every rule diagnostic.
- On every action call, a sensor's or an actuator's, when the tile after a parameter
  word does not begin an operand, the parser ends the word's value there, leaving the
  word lone with no value in its slot, and never consumes that tile: the tile after a
  lone word is left to the call, an enclosing call, or the side. A lone word is a
  parameter node with no value, so the tree keeps the word's own node, with its tile
  and span, where a word with a value has the node that pairs word and value; the rule
  editor reads that pairing for every parameter. For a parameter that does not declare
  `optionalValue`, the parser reports `ExpectedExpressionInSubExpr` at the word; for
  one that does, it reports nothing.
- Registration rejects `optionalValue` on an anonymous slot, on a modifier, and on a
  parameter inside a `repeat`, each with a message that names the tile id and the
  reason: an anonymous slot has no word, a modifier has no value, and a repeated
  parameter gathers its values into one list. User code reports each as a descriptor
  diagnostic with a stable code, and reports an `optionalValue` that is not a boolean
  literal as it reports such an `anonymous`.
- The assistant catalog renders a parameter's `optionalValue` with the argument, so
  the assistant can tell that a lone word of that parameter is a complete argument.
- Compiler tests pin the three states an action sees, for a sensor and an actuator, on
  the host and user-code surfaces, and pin that an action with no parameter declaring
  `optionalValue` has no presence slot, so its slot positions and argument buffer are
  those of its declared slots alone.
- The suggestion-compiler consistency oracle covers inline calls in both directions:
  every tile the picker offers can be extended to a side the parser accepts, complete
  and with no diagnostic, and every tile that can be is offered, within the limits
  `docs/devs/call-spec-matching.md` states (The Tile Picker Against the Rules). Its
  corpus holds a parameter that declares `optionalValue` and one that does not, and it
  covers a lone word of each on a sensor and on an actuator, before each kind of tile
  that does not begin an operand, a lone word of an inner call before an enclosing
  call's argument word among them, and at the end of the side.

## Picker and suggestions

At every position the picker offers every tile that can be extended there to a side the
parser accepts, complete and with no diagnostic, except a shaper that cannot repeat
where the run it would join holds it already (`docs/specs/shapers.md`, Enforcement).
The picker is led by validity alone: modifiers, parameters, values, and operators are
often valid at the same position, and then all of them are offered.

- **A position inside a side is judged by the tiles before it.** At a position inside a
  side -- in place of a tile, or before one -- the picker offers what it offers where
  the side ends just before that position. A tile placed there has to fit the tiles
  before it only; what it makes of the tiles after it the parser reports, as it does
  after any edit.
- **Arguments of every open call.** The picker offers the argument tiles of every call
  open at the position -- the innermost inline call and each call enclosing it -- by
  each call's spec at its current match position, exactly as it does for an actuator's
  call. A tile that two open calls both accept is offered once and binds to the
  innermost of them. A closed call's arguments are not offered. Where an open call's
  spec, at its current match position, has an anonymous leaf that accepts a value,
  value tiles are valid and offered there, alongside argument words and whatever
  operators are valid. After a parameter word that declares `optionalValue`, on every
  action call, a sensor's or an actuator's, a value for the word and every tile valid
  after a complete argument are valid, and all are offered.
- **Expression continuations whenever valid.** Infix operators, accessors, and
  close-paren are offered after an inline call whenever the enclosing expression
  accepts them, alongside the arguments of every open call. An operator that would
  close an inline call with unplaced required arguments is not valid: the rule would
  not parse cleanly.
- **Nothing that leaves an incomplete call behind.** While an inline call has unplaced
  required arguments, they are offered, and no tile that would close the call is: no
  enclosing call's argument and no expression continuation that takes the call's
  result. An arithmetic operator or accessor that extends an open argument value is
  offered as usual. After a parameter word that does not declare `optionalValue`, on
  every action call, only a value for the word is offered, as for any parameter
  awaiting its value.
- Inside anonymous slots of an enclosing call, an inline sensor's call with arguments
  is offered wherever that sensor without arguments is offered; the slot's type filters
  by the sensor's output type as usual.

## User-code surface

Any sensor takes any call definition, on every surface that declares sensors:
`createHostSensor`, `Sensor({...})` and user-defined libraries. A sensor's class is
declared as `docs/specs/sensor-composition.md` states. The host argument spec carries
`optionalValue?: true`, declared as `derived` is, and the user-code `param(...)` options
accept `optionalValue: true`, written as a boolean literal as `anonymous` is. A
user-code action reads the presence slot as `args.<name>Placed` (see Detecting a lone
parameter word).

## Scope

Core language, target-agnostic: the brain parser, expected-type checking, tile
suggestions and the consistency oracle, the editor's picker, registration of
`optionalValue` on the host argument spec and the user-code `param(...)` options, the
compiler's emission into presence slots, user-code lowering of `args.<name>Placed`, the
building of a user-code call definition from `param(...)` options, which carries a
parameter's `optionalValue` into it, and the assistant catalog. What changes: a call
definition gains a presence slot for each parameter that declares `optionalValue`, so
such an action's argument buffer and dispatch lines carry one more value per such
parameter, and the compiler emits `true` into it when the word is placed; and the
assistant catalog renders a parameter's `optionalValue` with the argument (see
Enforcement). What does not change: the VM, the opcode set, and the action calling
convention; the slot positions, argument buffers, and trace lines of every action
without such a parameter; and the compiled form of a lone word of a parameter that does
not declare `optionalValue`, which leaves its slot unfilled as an unplaced parameter
does. The argument-value rule and the rule "After a call's sensor tile, a modifier, or a
lone parameter word no value is open" hold for every sensor call. The lone parameter
word reaches the parameters of every action call, a sensor's or an actuator's.

## Deferred

- **Inline actuators** - actuators produce no value; nothing to embed. Revisit only if
  a value-returning actuator form ever exists.

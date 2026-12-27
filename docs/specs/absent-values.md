---
title: absent values (nothing as an operand and as an argument)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-03
updated: 2026-12-20
---

# Spec: absent values

A core, target-agnostic language rule: what an absent value -- **nothing** -- is, where
one comes from, what each operator makes of one, and what one does as the value of an
action's argument. The operator rules, and what the two core conversions to boolean
make of a present value, are host-function behavior every VM implements, and the
truthiness of not-a-number is opcode behavior every VM implements; the conversion rule,
what a conversion makes of nothing, is an obligation on every compiler that emits an
implicit conversion, and the argument rule is an obligation on the brain compiler; both
are carried out with ordinary bytecode.

## What nothing is

Nothing is the nil value: no value at all. It is not `0`, `false`, the empty string,
not-a-number, or an empty collection; each of those is a value, and a brain uses it like
any other.

Where this spec says an operand "is nothing", it means the operand evaluated to nil.

### The nothing test

A compiler tests a value for nothing in two places: a placed argument value, where
nothing suppresses the call (see Suppression), and a value about to be implicitly
converted, where nothing skips the conversion (see Operators). A literal is exempt from
both. In this spec a **literal** is the nil literal or a literal tile of a non-nullable
number, boolean, string, or enum type, whose value is fixed when the rule is written. A
tile a host registers as a literal of any other type -- a host's literal tile of a
struct type, for one -- carries a value the host may resolve when the rule runs, and is
a value like any other: it is tested when placed, and guarded when converted as an
operator operand or an assigned value. The test depends on the value's static type and
applies to the value before any conversion:

- A value whose static type is number, boolean, or string is nothing exactly when it is
  nil. `0`, `false`, the empty string, and not-a-number pass.
- A value of any other static type -- list, map, buffer, struct, enum, function, `Any`,
  or a union -- counts as nothing exactly when it is nil, void, unknown, an error value,
  or a struct whose type's existence hook reports it gone. Every other value passes, the
  falsy ones included: an empty list, an empty map, an empty buffer, and a `0`,
  not-a-number, `false`, or `""` held in a value whose static type is `Any` or a union.

A compiler carries the test out with opcodes and host functions the VM contract
requires of every VM, by its own means. For a number, boolean, or string value the test
is a test for nil. For a value of any other static type, telling a present falsy value
from nothing needs a type discrimination: a truthy value passes, and a falsy value
passes when `TYPE_CHECK` finds it a boolean, number, string, list, map, or buffer, of
the types its static type admits; a falsy value of none of them is nothing. A struct,
enum, or function value admits none of them, so its truthiness alone decides.

## Where nothing comes from

| Source | Result |
| --- | --- |
| The nil literal | Nothing. |
| A variable read before any store, when its type has no starting value | Nothing. `Number` starts `0`, `Boolean` `false`, `String` `""`, and a struct type may declare a starting value (VM contract, Variable access). |
| An assignment whose value is nothing | The variable holds nothing; it does not return to its starting value. |
| `/` or `%` by zero, of either sign | Nothing. |
| An arithmetic operator given an operand that is nothing, not-a-number, or not a number | Nothing. |
| An arithmetic result that is not-a-number | Nothing. |
| String `+` given an operand that is not a string | Nothing. |
| An implicit conversion applied to nothing | Nothing (see Operators). |
| A field read whose object, or any object down its chain of reads, is falsy | Nothing, and no later read in the chain runs. |
| A presence-gated sensor with no reading | Nothing. A presence-gated sensor reads nothing exactly when it has no reading. |
| A suppressed call (see Arguments) | Nothing. |
| An action that returns nil, and an output no call has written | Nothing. |
| `and` / `or` whose deciding operand is nothing | Nothing (see Operators). |
| An operator use no overload takes (a type problem) | Nothing, after its operands evaluate. |

Not-a-number is not nothing: a sensor reading not-a-number delivers a value, and the
nothing test passes it. It is an invalid operand for every arithmetic operator and
comparison, so arithmetic on it yields nothing. It is falsy, as `0` is, wherever
truthiness is tested: a WHEN side whose value is not-a-number does not fire under the
truthiness gate, and `and` and `or` convert a not-a-number operand to `false`, as they
convert `0`, so `$n and $b` is `false` and `$n or $b` is `$b` when `$n` is not-a-number
and `$b` a boolean. Falsy, it stays a value: the nothing test for a number is a test
for nil, and for a value of static type `Any` or a union a falsy not-a-number passes
because `TYPE_CHECK` finds it a number.

A conversion to boolean has the truthiness of its operand. A number converts to `false`
when it is `0`, of either sign, or not-a-number, and to `true` otherwise, so in a tile
rule `not $n` is `true` and `WHEN $n` does not fire when `$n` is not-a-number. A string
converts to `false` when it is empty and to `true` otherwise, a string of only
whitespace included.

## Operators on an absent operand

Each operator use resolves to one overload by the static types of its operands, at
compile time. At run time an operand of any static type may be nothing; the rule for
each class:

- **Arithmetic** (`+ - * / % **`, negate, and the bitwise and shift operators on
  numbers): an operand that is nothing, not-a-number, or not a number makes the result
  nothing. A not-a-number result is nothing. `/` and `%` by zero are nothing.
- **Number comparisons** (`< <= > >= == !=`): an operand that is nothing,
  not-a-number, or not a number makes the result `false`, `!=` included. `$x != 5` is
  `false` when `$x` is nothing.
- **String operators**: `+` with an operand that is not a string is nothing; `==` and
  `!=` with such an operand are `false`.
- **Comparison with nil**: `==` and `!=` between a number, boolean, or string and the nil
  literal, in either order, test presence: `$x == nil` is `true` exactly when `$x` is
  nothing, and `$x != nil` exactly when it is not. `nil == nil` is `true`, `nil != nil`
  is `false`, and `not nil` is `true`. For a number, a boolean or a string, these are the
  one way to ask whether a value is nothing.
- **Enum comparisons**: `==` and `!=` between two values of different enum types, or
  with an operand that is nothing, are `false`. An operand that is a number or a string
  stands for the member it is the value of: the two are compared by value.
- **`and` and `or`** read each side as true or false: each operand that is not a boolean
  converts to a boolean on its own, by its implicit conversion (see Implicit conversions
  below), then they test truthiness and short-circuit; their result is the converted
  operand that decides it: `a and b` is `a` when `a` is falsy and `b` otherwise;
  `a or b` is `a` when `a` is truthy and `b` otherwise, each converted, and the right
  operand is not evaluated when the left decides. So `7 and 0` is `false`, `"" or "x"`
  is `true`, and `$n or 7` is `true` when `$n` is not-a-number. Nothing is falsy and is
  not converted, so `$a and $b` is nothing when `$a` is nothing, and `$a or $b` is
  nothing when `$a` is falsy and `$b` is nothing. An `and` or `or` with an operand of a
  type that has no conversion to a boolean, such as a struct type with none registered,
  a value of the `any` type, or the nil literal, is a type problem and is nothing, as
  every operator use no overload takes is.
- **`not`, `==`, and `!=` on booleans**: an operand that is nothing or not a boolean
  (void, unknown, an error value, or a value of any other kind) makes `not` `true`, as
  `not nil` is, and makes `==` and `!=` `false`, `!=` included, when either operand or
  both is such at run time, as for numbers and strings. When `$b` is nothing, `not $b`
  is `true`, while `$b == false`, `$b != true`, and `$b == $c` are `false`, the last
  even when `$c` is nothing too. Presence is asked only against the nil literal:
  `$b == nil` resolves to the comparison with nil, and `$b == $c` to boolean `==`.
- **Implicit conversions**: a conversion applied to an operand that is nothing yields
  nothing, never a value of its target type, and the operator it feeds then sees an
  operand that is nothing. Every compiler that emits an implicit conversion applies the
  nothing test to the value and skips the call when it is nothing, and nothing stands
  as the result; no implicit conversion, whether core, compiled from a convert
  function, or registered by a target, is called with nothing. In a tile rule an
  argument value passes the nothing test before its conversion, so there the rule
  decides operator operands and assigned values.
- **A string with a part that is nothing** is nothing: the part's conversion to a
  string is skipped, and string `+` on an operand that is not a string is nothing.
- **Assignment** stores the value it is given, nothing included, and evaluates to it.
  Assignment to a field of an object that is falsy stores nothing and discards the
  value; assignment of nothing to a field of a present struct stores nothing there.

```
DO $ratio = $hits / $tries              // $tries is 0: $ratio holds nothing
WHEN $ratio == nil  DO $ratio = 0       // asks whether $ratio is nothing
WHEN $ratio > 0.5   DO beep             // false while $ratio is nothing
DO say "score " + $s                    // $s is nothing: the text is nothing, no say
```

Arithmetic, the comparisons, the string operators, the comparisons with nil, the enum
comparisons, and `not` are host functions every VM implements, under the core function
ids, and the rules above for an operand that is nothing bind each of them on every VM.
`and`, `or`, assignment, and the field-read guard are compiler lowering over the
control-flow, variable, and struct opcodes; no VM implements them as functions, and no
rule the brain compiler emits calls the core host functions registered for boolean
`and` and `or`. What a conversion makes of nothing is compiler lowering too: the
compiler skips the call, so the rule asks nothing of any conversion.

## Arguments

### Empty slots, placed values, and lone parameter words

A bare slot is in one of two states, and a parameter in one of three:

| Slot | State | The call |
| --- | --- | --- |
| Bare | **Empty**: no value placed | Runs. The slot arrives as nothing; the action applies its default. |
| Bare | **Placed**: a value placed | A value that is not a literal is tested; one that is nothing suppresses the call. |
| Parameter | **Empty**: the word not placed | Runs. The slot arrives as nothing; the action applies its default. |
| Parameter | **Lone word**: the word placed with no value after it | Runs. The slot arrives as nothing; the action decides what the word means. |
| Parameter | **Placed**: the word placed with a value after it | A value that is not a literal is tested; one that is nothing suppresses the call. |

A slot is also empty when it belongs to an option of an optional, conditional, or choice
group that was not taken, or is a repeated slot with no values. An empty slot arrives at
the action as nothing, and the action applies its own default (a declared default, or a
value derived from the rule's WHEN result).

A **lone parameter word** is neither an empty slot nor a placed value: it places no
value, so nothing in it is tested, the action is dispatched, and the parameter's slot
arrives as nothing, for the action to read as a flag, as its default, or as a reason to
stop. Its grammar, and how an action tells it from an unplaced parameter, whose slot is
empty, belong to `docs/specs/inline-action-arguments.md`, which defines argument
grammar.

A **placed value** is a bare value, or a value following a parameter word. Every placed
value that is not a literal is **tested** (see The nothing test) as soon as it
evaluates. A literal is never tested; the nil literal arrives as nothing, exactly as an
empty slot does, so placing it is how an author asks for the action's default in a slot
that must be filled. A placed value the build drops as uncompilable evaluates to
nothing, is tested, and suppresses its call.

A modifier carries no value and is never tested; it arrives as the count of its
occurrences.

### Suppression

When a tested value is nothing, the call is **suppressed**:

- no later argument value of the call evaluates;
- the action is not dispatched: no body runs, no handle is allocated, no `AWAIT` runs,
  the call site's per-call state is untouched, none of the action's outputs is written,
  and an observable trace records no line for the call;
- the call's result is nothing.

Each placed value of a repeated slot is tested on its own, and one value that is nothing
suppresses the whole call.

```
DO move speed $s        // $s is nothing: move does not run
DO say "hi" for 10 / $n // $n is 0: the duration is nothing, say does not run
DO say "hi"             // the duration slot is empty: say uses its default
DO switch page nil      // a literal: arrives as nothing, as an empty slot does
DO emit all 1 $p.x 2    // $p is nothing: one value of the repeated slot suppresses
```

### Order of evaluation

A call's argument values evaluate in placement order: bare values and parameter values
together, in the order their tiles are placed in the rule. All values of one repeated
slot evaluate together, at the position of the slot's first value, so a value of
another slot placed between two of them evaluates after both. A modifier carries no
value and evaluates nothing, and a lone parameter word places no value. Evaluation
stops at the first tested value that is nothing; the values before it have evaluated
and their effects stand.

```
DO say for $t $msg      // $t evaluates first; $t is nothing: $msg is not evaluated
DO say $msg for $t      // $msg evaluates first; $t is nothing: say does not run
```

### What a suppressed call means for the rule

- **A suppressed sensor call** reads nothing. As the whole WHEN side it keeps the rule
  from firing under either WHEN gate. As an operand it is an operand that is nothing,
  and the operator rules above decide. Its outputs keep the value the sensor last wrote,
  or nothing before it has run.
- **A suppressed actuator call** does not act. The DO side continues with what follows
  it, and the rule's firing stands. A suppressed asynchronous actuator does not park its
  rule: the firing goes on in the same think as though the action had completed.

```
WHEN signal period $p  DO show smile   // $p is nothing: signal is not read, no fire
WHEN probe $target     DO beep         // $target is nothing: probe reads nothing
DO wait for $t                         // $t is nothing: the rule does not park
```

## The WHEN gates

What a WHEN side's value does to its rule is the VM contract's (`docs/specs/contracts/
vm-contract.md`, Section boundary markers): `WHEN_END` fires on truthiness, and nothing
and not-a-number are falsy; `WHEN_END_PRESENT`, chosen only for a rule whose WHEN side
is exactly a presence-gated sensor's call (or that call followed only by value-reading
shapers with no Boolean output; `docs/specs/shapers.md`, The firing bit of a shaped
WHEN), fires on any value but nothing, not-a-number included. This spec adds nothing to
either gate beyond the truthiness of not-a-number (see Contract text this spec owes).

## Enforcement and testing

- **The brain compiler emits a call's argument values in placement order**, bare and
  parameter values interleaved as their tiles are placed, a dropped value at the
  position of its tiles, and a repeated slot's values together at the position of the
  slot's first value; modifiers carry no value and need no position.
- **The brain compiler emits the nothing test** after every placed value that is not a
  literal, bare and parameter values alike, before the value's conversion. Whether a
  value is a literal is decided by the value itself: a literal following a parameter
  word is exempt as a bare literal is. A suppressed call drops its argument buffer and
  pushes nil as its result. A lone parameter word emits nothing into its slot and no
  test.
- **The brain compiler guards each implicit conversion** of an operator operand and of
  a value assigned to a variable or a field with the nothing test. A value that is
  nothing skips the call and leaves nil, never a void, unknown, error, or gone-struct
  value, where the converted value stands. A literal other than nil is never nothing
  and is not guarded, and no conversion is emitted for the nil literal, which stands as
  nothing. A placed argument value is not guarded: one that is not a literal has passed
  the nothing test before its conversion. A skipped conversion compiled from a convert
  function is not dispatched, so an observable trace records no line for it; a host
  conversion records no line whether it is called or skipped.
- **Compiler tests** run compiled brains and pin, for bare and parameter values each: a
  value that is nothing suppresses an actuator and a sensor; `0`, `false`, the empty
  string, and not-a-number pass; an empty list, an empty map, and an empty buffer pass,
  and so do a `0`, a not-a-number, a `false`, and an empty string held in a value whose
  static type is `Any` or a union; a literal of each kind -- number, boolean, string,
  enum, and nil -- is not tested; an empty slot arrives as nothing and the action
  applies its default; one nothing value of a repeated slot suppresses; no value after
  the first nothing evaluates, across the bare and parameter values; values evaluate in
  placement order, pinned with a parameter value placed before a bare value and with a
  bare value placed before a parameter value, each with an observable later value left
  unevaluated when the first is nothing; a suppressed asynchronous call allocates no
  handle and does not park its rule; a suppressed sensor writes none of its outputs; a
  struct value whose existence hook reports it gone suppresses; a host's literal tile of
  a struct type whose existence hook reports its value gone is tested and suppresses, in
  a single slot and as an element of a repeated slot, and the same tile holding a
  present value passes; a literal tile of a nullable number type holding nil suppresses,
  and one holding a number passes; a dropped bare value suppresses. They pin that a lone
  parameter word dispatches the action, an actuator and a sensor each, with the word's
  slot arriving as nothing. They pin the conversion guard: a core host conversion and a
  conversion compiled from a convert function, each converting an operator operand and
  an assigned value, are not called when the value is nothing, and nothing stands as the
  result; each is called on a present value, a falsy one included; a host's literal tile
  of a struct type whose existence hook reports its value gone is not converted as an
  operator operand, as a value assigned to a variable, or as a value assigned to a
  field, and nothing stands at each, while the same tile holding a present value
  converts at each; a literal tile of a nullable number type holding nil is not
  converted at any of the three, and one holding a number converts at each; a number, a
  boolean, a string, and an enum literal convert untested, and no conversion is emitted
  for the nil literal; a converted argument value is tested once, before its conversion;
  and `"score " + $s` with `$s` nothing is nothing.
- **Operator tests** pin every rule under Operators for an operand that evaluates to
  nothing at run time, not only for the nil literal, and pin boolean `not`, `==`, and
  `!=` on an operand that is neither a boolean nor nothing.
- **VM and compiler tests** pin not-a-number as falsy: `JMP_IF_FALSE` jumps on it and
  `JMP_IF_TRUE` does not, a WHEN side whose value is not-a-number does not fire under
  `WHEN_END`, and `and` with a not-a-number left operand yields `false` and `or` its
  right operand.
- **Conversion tests** pin the core conversions to boolean on present values: number to
  boolean converts `0` and not-a-number to `false` and another number to `true`, and
  string to boolean converts the empty string to `false` and a string of spaces and
  another string to `true`.
- **Conformance corpus.** The corpus pins the bare-value test (actuator, sensor,
  repeated slot, asynchronous actuator, struct existence hook), the passing falsy values,
  the nil literal as an argument, `/` and `%` by zero, the comparisons with nil on
  literals, `<` on a sensor reading that is nothing, and nil field reads and writes. It
  gains a case for each of:
  - a parameter's value that is nothing suppressing an actuator and a sensor, beside a
    literal parameter value that is not tested;
  - a lone parameter word: the action runs, and its dispatch line carries `nil` in the
    word's slot;
  - a later value whose evaluation is observable (a sensor that dispatches) left
    unevaluated after a value that is nothing;
  - a parameter value placed before a bare value: the parameter value evaluates first,
    and when it is nothing the bare value, a sensor that dispatches, is not evaluated;
  - a suppressed asynchronous sensor, and a suppressed awaited actuator whose rule does
    not park;
  - arithmetic, negate, and bitwise operators on an operand that is nothing at run time,
    and an arithmetic result that is not-a-number;
  - `<=`, `>`, `>=`, `==`, and `!=` on a number operand that is nothing at run time, and
    every comparison on a not-a-number operand;
  - string `+`, `==`, and `!=` on an operand that is nothing at run time;
  - `and` and `or` with an operand that is nothing, each side;
  - a WHEN side whose value is not-a-number, which does not fire, and `and` and `or`
    with a not-a-number left operand;
  - a variable assigned nothing, read on a later think;
  - boolean `not` on an operand that is nothing at run time, reading `true`, and boolean
    `==` and `!=` with one operand that is nothing and with both, each reading `false`;
  - each core implicit conversion of an operator operand and of an assigned value that
    is nothing at run time, standing as nothing;
  - in the implicit-conversions coverage, number to boolean on `0`, not-a-number, and
    another number, and string to boolean on the empty string, a string of spaces, and
    another string, each value present;
  - a placed value whose static type is `Any` holding `0`, not-a-number, `false`, and an
    empty string: each passes, the action runs, and its dispatch line carries the value;
  - a placed value that is an empty list: the action runs, and its dispatch line carries
    the empty list.
- **User docs.** The concept page on nothing states the argument rule for bare and
  parameter values alike, what a lone parameter word does, and the operator rules above.
- **A stated gap in the trace.** A suppressed call is not dispatched, so an observable
  trace records no line for it and cannot show that an action was skipped because an
  argument was nothing; the trace of a suppressed call reads like the trace of a call
  never reached. Closing the gap is a change to the trace format, which this spec does
  not make.

## Scope

Core language, target-agnostic. The work is in the reference compiler's emission: the
nothing test is emitted after every placed value that is not a literal, the parameter
values included, with a literal decided by the parameter's value. The conversion guard
is emitted before every implicit conversion of an operator operand or an assigned value
that is not a literal. The reference compiler emits a call's argument values in
placement order; this is compiler emission over the argument grammar
`docs/specs/inline-action-arguments.md` defines, not a grammar rule. With them go the
compiler and operator tests above, the user docs, and the conformance cases above, whose
programs and traces are minted with the reference compiler.

The argument rule and the conversion rule ask nothing of a VM beyond what the VM
contract requires of every VM: the tests, the suppression, and the skip are ordinary
bytecode, `TYPE_CHECK` included. The conversion rule governs only a value that is
nothing, which no conversion receives, so it binds no conversion host function. A
present value is the conversion host function's to convert, and for the two core
conversions to boolean that is host-function behavior binding every VM: number to
boolean and string to boolean each give their operand's truthiness. The rules for
boolean `not`, `==`, and `!=` on an operand that is nothing or not a boolean are
host-function behavior, and they bind the host functions of every VM.
The falsiness of not-a-number is VM behavior that binds every VM: its truthiness test,
which `JMP_IF_FALSE`, `JMP_IF_TRUE`, and `WHEN_END` apply, counts not-a-number as
falsy, and so every truthiness test a compiler emits -- the lowering of `and` and `or`,
the field-read guard, and every conditional jump -- does too.

### Contract text this spec owes

When this spec is implemented, `docs/specs/contracts/vm-contract.md` gains:

- **The nothing-operand rule for operators**, beside the invalid-operand conventions
  under Numeric semantics: an operand that is nil, not-a-number, or of the wrong kind
  makes arithmetic nil and a number or string comparison `false`; string `+` on such an
  operand is nil; the comparisons with nil test presence; boolean `not` of a nil operand
  or one that is not a boolean is `true`, and boolean `==` and `!=` with a nil operand
  or one that is not a boolean are `false`. It states that `and` and `or` are compiler
  lowering, call no host function for the operator, and convert an operand that is not
  a boolean by its implicit conversion first.
- **The nothing test and the conversion guard as obligations on the compilers**, under
  Action calls beside the statement that there is no per-call presence map: the brain
  compiler evaluates a call's argument values in placement order, applies the nothing
  test to every placed value that is not a literal (the nil literal, or a literal of
  number, boolean, string, or enum type), and suppresses the call when one is nothing,
  and a lone parameter word places no value; and no compiler that emits an implicit
  conversion calls it with nil, so a conversion of nil is nil because the call is
  skipped, an obligation on every such compiler and on no conversion. A VM sees
  ordinary bytecode and owes the test and the guard nothing beyond the opcodes and host
  functions the contract requires of it. Beside `TYPE_CHECK`, the contract gains the
  native-type number each operand value names, which the nothing test relies on, and
  the statement that an error value and a handle value match none.
  `docs/specs/contracts/observable-trace.md` gains the matching sentence: a suppressed
  call is not dispatched and records no line.
- **Not-a-number among the falsy values**, in the truthiness rule under Control flow:
  not-a-number joins numeric `0` as a falsy number, and "nonzero numbers" among the
  truthy values reads as numbers that are neither zero nor not-a-number.
- **The core conversions to boolean**, beside the truthiness rule under Control flow:
  each conversion to boolean has the truthiness of its operand. Number to boolean is
  `false` for `0`, of either sign, and not-a-number, and `true` for every other number;
  string to boolean is `false` for the empty string and `true` for every other string, a
  string of only whitespace included.

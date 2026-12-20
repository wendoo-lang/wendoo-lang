---
title: sensor composition (inline and head-only sensors)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-03
updated: 2026-12-19
---

# Spec: sensor composition

A core, target-agnostic parser, language-service, and registration feature: a sensor
is inline unless it is declared head-only. An inline sensor is a value like any other
and composes anywhere its output type is legal; a head-only sensor heads a WHEN side
and nowhere else. Every sensor's result is usable at once: operators and accessors
follow any sensor call at the head of a WHEN side. Inline action arguments
(`docs/specs/inline-action-arguments.md`) is the prerequisite: it defines the
inline-call grammar and the argument rules this spec builds on.

## The two classes

- **Inline** (the default). An inline sensor may appear wherever a value of its output
  type is legal, on either side of a rule: the head of a WHEN side, an operand of any
  operator, an argument value of any call, the DO side.
- **Head-only** (declared). A head-only sensor may appear only as the head of a WHEN
  side. Its single result may be compared, computed with, or accessed like any value.

Both classes have one call grammar, the full sensor call grammar of the prerequisite,
anonymous leaves included. The classes differ only in position. No sensor is
statement-level under this spec: a head-only sensor is an expression primary confined
to the head, and the prerequisite's statement-level adjacency rule applies to
actuators alone.

Tile names in the samples are illustrative; `timeout` is a core tile.

```
WHEN light-level > 50            DO move speed light-level  // inline, both sides
WHEN wave period 2s > 0.5        DO beep                    // inline, with a parameter
WHEN timeout $delay * 2          DO beep                    // inline, bare argument
WHEN nearest-food distance < 10  DO eat                     // head-only, result accessed
```

### Choosing the class

Each sensor's author decides its class: declaring a sensor head-only is the author's
judgment. Nothing about a sensor selects its class for it, asynchrony included, and
the platform infers no class. Reasons an author might declare a sensor head-only:

- it writes state that other tiles in the rule read (outputs, rule variables), so a
  second call or a skipped call leaves those tiles ambiguous or stale;
- a skipped read loses something that will not come again (a consumed event or queue
  entry);
- it is slow to return;
- it is expensive to evaluate.

A sensor's outputs are rule variables of the rule being evaluated, one for each output
type and name, so two calls of the same sensor in one rule write the same outputs.

A sensor that keeps only its own per-call-site state is not unsuited to mid-rule use
on that account; like any stateful tile, it observes only the evaluations it is
sampled on.

Whenever its WHEN side is evaluated, a sensor at the head is evaluated exactly once,
before any operator that uses its result. Mid-rule it can be evaluated on every
firing, conditionally (the right operand of `and` and `or` is short-circuited), or
more than once in one rule.

The class constrains where a sensor may appear within one rule. It says nothing about
several rules reading the same sensor: a sensor that must behave well when read from
several rules provides that itself. It says nothing, either, about whether the WHEN
side that holds the sensor is evaluated: a child rule's WHEN side is evaluated only
when its parent fires, and an `otherwise` or `then` rule's only once its trigger mode
arms the rule's evaluation.

### The core sensors

The core's own sensor tiles state their class through the tile model. Every one is
inline: no core sensor tile declares `headOnly`, and the flag serves the sensors a
target or a user defines.

| Sensor | Class | Reason |
| --- | --- | --- |
| `random number` | inline | A fresh value per read is its purpose. |
| `current page` | inline | A pure read of page state. |
| `previous page` | inline | A pure read of page state. |
| `this page starts` | inline | It keeps only its own per-call-site state; a skipped read delays its answer rather than losing it. |
| `timer` (`timeout`) | inline | It keeps only its own per-call-site state. |

## Using a sensor's result

The **head** of a WHEN side is its first primary: the first tile of the side, or the
first tile after nothing but prefix operators and opening parentheses. A child rule's
WHEN side has a head of its own. A sensor call at the head is a value like any other:
after its last argument, the call's result is the left operand of whatever infix
operator follows, and the base of whatever accessor follows. This holds for every
sensor, inline or head-only, with or without arguments.

```
WHEN button A pressed            DO show smile    // the call alone
WHEN received number > 5         DO show number   // the result compared
WHEN nearest-food distance < 10  DO eat           // the result accessed, then compared
WHEN not button A pressed        DO show frown    // a prefix operator before the head
```

- **Argument values.** A sensor call's argument values follow the prerequisite's rule
  "Argument values are arithmetic", on inline and head-only sensors alike.
- **After a sensor tile or a modifier.** What follows a call's sensor tile or a
  modifier follows the prerequisite's rule "After a call's sensor tile, a modifier, or
  a lone parameter word no value is open", on inline and head-only sensors alike.
- **Gate selection follows from the root.** The WHEN gate is chosen by the VM
  contract's gate rule (`docs/specs/contracts/vm-contract.md`, `WHEN_END_PRESENT`):
  a rule whose WHEN root expression is exactly a presence-gated sensor's call (or that
  call followed only by value-reading shapers with no Boolean output;
  `docs/specs/shapers.md`, The firing bit of a shaped WHEN) gates on presence, and
  every other rule gates on truthiness. A presence-gated sensor followed by an operator
  or accessor is not the root, so `WHEN received number > 5` gates on the truthiness of
  the comparison.

## Declaring a sensor

Every surface that declares a sensor carries one member, `headOnly`, a boolean. Absent
or `false`, the sensor is inline; `true`, it is head-only. The member names the
position, not a reason: one member serves every reason an author has for it. Nothing
else about a sensor selects its class. The class belongs to a sensor tile; a
sensor-kind host action with no tile has none.

- **Host registration** (`createHostSensor`): `headOnly?: boolean` is an option. The
  option type has no `inline` member; one written is handled as any unknown option is.
- **User code** (`Sensor({...})`): `headOnly` is a config member written as a boolean
  literal. The config has no `inline` member; one written is reported as any unknown
  config member is.
- **A tile catalog carried as data**: `headOnly` is a field of a sensor's tile entry,
  written only when true. The catalog has no `inline` field.
- **The tile model**: an inline sensor tile carries `TilePlacement.EitherSide |
  TilePlacement.Inline`, and a head-only sensor tile carries `TilePlacement.WhenSide`
  alone. A sensor tile defined with no placement is inline; a sensor tile has no other
  placement.

```
Sensor({ name: "light level", ... })
Sensor({ name: "slow scan", headOnly: true, args: [...], ... })
```

## Enforcement

The rules are compile-time validations, and the picker agrees with the compiler:

- **A head-only sensor outside the head** is a compile-time error with a stable
  diagnostic code, reported at the sensor's tile, in every position: a right-hand
  operand, the operand of a prefix operator that is not at the head, a parenthesized
  group that is not at the head, an argument value of any call, the position directly
  after a parameter word included, where the tile is reported as a head-only sensor
  out of position. On the DO side the WHEN-side placement reports it through the
  placement diagnostic (`TilePlacementSideMismatch`).
- **A complete sensor call at the head continues**: an infix operator or accessor
  after it parses as an operation on its result, never as a second expression.
- The parser reports incomplete or malformed sensor calls with the standard
  structured action-call diagnostics, surfaced like every rule diagnostic.
- The suggestion-compiler consistency oracle covers both classes in both directions,
  with no exception: every offered position parses, and every parseable position is
  offered. Its corpus holds an inline sensor with a modifier, a parameter, and an
  optional bare value, a head-only sensor, and a presence-gated head-only sensor, each
  at the head with an operator and an accessor after it, and each head-only sensor
  tried at every non-head position. Its head-only sensors are test fixtures, since no
  core sensor tile is head-only.

## Picker and suggestions

The picker is led by validity alone: at every position it offers every tile the
parser accepts there.

- **After a sensor at the head.** Once the head call has no unplaced required argument
  and no open argument value, the picker offers the infix operators that accept its
  output type and the accessors of that type, alongside the arguments and values the
  prerequisite's picker rules offer at that position. After an argument value, the
  prerequisite's picker rules decide which operators are offered.
- **Head-only sensors only at the head.** A head-only sensor is offered as the first
  tile of a WHEN side and after the prefix operators and opening parentheses that may
  precede the head, and nowhere else.
- **Inline sensors wherever a value is.** An inline sensor is offered wherever a value
  of its output type is offered, on either side, filtered by type as usual.
- **Nothing that leaves an incomplete call behind.** While a head call has unplaced
  required arguments, no tile that would take its result is offered.

## Sentence composition

Projection reads a WHEN side by its parsed root, with no new rendering machinery:

- A side whose root is the head sensor's call, negated or not, reads through the
  sensor's frame, with its arguments as the frame's object.
- A side whose root is an operator or accessor taking the head sensor's result reads
  as a subjectless condition, every tile rendering in tile order into the one slot,
  exactly as a side headed by an inline sensor reads.

## User-code surface

`Sensor({...})` accepts `headOnly: true` or `headOnly: false` as a boolean literal; a
non-literal value is a descriptor diagnostic with a stable code. A config without
`headOnly` declares an inline sensor. An `inline` member is reported as any unknown
config member is. The ambient `SensorConfig` type documents `headOnly` with the
reasons under Choosing the class and has no `inline` member. The same contract binds
every surface that declares sensors, user-defined libraries and target tile catalogs
included.

## Scope

A breaking change to every surface that declares a sensor, on every target: the host
registration option, the user-code config and its ambient type, tile catalogs carried
as data, and the core tile model. Every sensor receives its class in this change, and
each sensor's author decides its class. Core language, target-agnostic: the brain
parser (head continuation, the head-only position check), sentence projection, tile
suggestions and the consistency oracle, the editor's picker, and registration. No
compiler-emission, runtime, or VM change: a sensor call as an operand compiles as an
inline call does, the WHEN gate follows the VM contract's root rule, and the action
calling convention is untouched. The prerequisite is
`docs/specs/inline-action-arguments.md`.

---
title: inline action arguments (modifiers and parameters in expressions)
status: Draft
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-11-29
updated: 2026-11-29
---

# Spec: inline action arguments

A core, target-agnostic parser and language-service feature: an inline sensor may
declare modifiers and parameters, so argument-bearing calls compose inside value
expressions. Parameterized signal sources and shaper arguments are the motivating
consumers; each is specified in its own spec, over this grammar.

## What an inline call is

An **inline** tile (`TilePlacement.Inline`) is an expression primary: it embeds in
value expressions, operators and accessors can follow its result, and it never
terminates an enclosing expression the way a statement-level call does. An **inline
call** is an inline sensor together with its arguments.

- **Modifiers and parameters only.** An inline sensor's call grammar is the core
  call-spec grammar (`bag`/`choice`/`optional`/`repeat`/`conditional`, `mod`/`param`
  leaves, slot-indexed via `mkCallDef`), with one exclusion: **anonymous argument
  leaves are not declarable on an inline sensor**. A modifier is a word tile and a
  parameter is a word tile followed by a value, so neither can be mistaken for an
  operand or an operator; a bare anonymous expression can, which is why it stays
  statement-level.
- **Sensors only.** Actuators produce no value and have nothing to embed; they stay
  statement-level calls. Output tiles are already inline and carry no call grammar;
  they are unchanged.
- **The compiled form is the ordinary call.** An inline call produces the same sensor
  expression, typing, and action-convention dispatch as the equivalent statement-level
  call. No new opcode and no VM-contract change.

```
WHEN wave period 2s > 0.5          // an inline call's result as a comparison operand
DO   move speed wave period 2s     // an inline call as a parameter's value
WHEN (wave period 2s) > 0.5        // parentheses close the call explicitly
```

## Grammar and binding

- **Argument words bind to the innermost call.** After an inline head, its call spec
  matches the following tiles greedily, exactly as a statement-level call's spec does.
  A modifier or parameter word binds to the innermost enclosing call whose spec, at
  its current match position, accepts it; a word the inner spec does not accept closes
  that call and offers itself outward -- to an enclosing call's spec, or, where no
  spec claims it, as the expression terminator it is today. Argument matching is by
  tile identity, so two argument words spelled alike are still distinct tiles.
- **Parameter values are tight.** Inside an expression, an un-parenthesized parameter
  value is a maximum-precedence operand: a literal, variable, output, inline call, or
  parenthesized expression, with prefix operators and postfix accessors -- never a
  binary operator. `wave period 1s + 1s` therefore parses as `(wave period 1s) + 1s`;
  the sum is written `wave period (1s + 1s)`. A statement-level call's parameter
  values keep their current greedy parse: the tight rule applies exactly where the
  call is embedded in a larger expression.
- **Parentheses close a call.** A parenthesized inline call is complete: tiles after
  the closing parenthesis belong to the enclosing expression or call. This is the
  escape hatch when an enclosing call declares an argument word the inner call would
  otherwise claim: `move speed (wave) period 2s` gives `period` to `move`.
- **The statement-level adjacency rule is unchanged.** A non-inline sensor or actuator
  still starts a primary and still terminates an adjacent expression (`move forward`
  stays an action call followed by its argument, never a multiplication of
  neighbors). Inline calls do not terminate enclosing expressions; their argument
  words are claimed by spec matching before any termination applies.
- **Completeness gates like any call.** An inline call with unplaced required
  arguments is an incomplete parse with the standard diagnostics; the rule gates on
  the completed rule parsing cleanly, exactly as composition already requires.

## Typing

A parameter value type-checks against its declared slot type exactly as at statement
level, conversions included. The inline call's result type is the sensor's output
type, feeding operator overload resolution and expected-type checking unchanged.

## Enforcement

The grammar rules are compile-time and registration-time validations, and the picker
agrees with the compiler:

- **Registration rejects anonymous leaves on inline sensors**: a sensor declared
  `inline` whose call spec contains an anonymous argument leaf is a registration
  error with a precise message. Modifiers and parameters in any combinator are legal.
- The parser reports incomplete or malformed inline calls with the standard
  structured action-call diagnostics, surfaced like every rule diagnostic.
- The suggestion-compiler consistency oracle covers inline calls in both directions:
  every offered argument position parses, and every parseable argument position is
  offered.

## Picker and suggestions

- After an inline head with declared arguments, the candidate strip offers the call's
  argument tiles by its spec, exactly as it does for a statement-level call. While
  required arguments are unplaced, they are what is offered.
- Once the call is complete, the strip offers both continuations that are then legal:
  the call's remaining optional arguments and the expression's continuations (infix
  operators, accessors, close-paren). Operators are offered after an inline call only
  once the call is complete.
- Inside anonymous slots of an enclosing statement-level call, inline calls with
  arguments are offered wherever bare inline sensors are offered today; the slot's
  type filters by the sensor's output type as usual.

## Sentence composition

An inline call's argument words follow its word in tile order, joined by the ordinary
word glue, inside whatever slot the call renders in -- a frame's object, the
subjectless condition, or an argument phrase. Word order equals tile order, the comma
invariant is untouched, and an incomplete call reads with its bare completion
(`language.bare`), the same mechanism statement-level calls use. No new rendering
machinery exists.

## User-code surface

`createHostSensor` accepts `inline: true` together with a call definition whose spec
holds modifiers and parameters; it rejects, at registration, an inline sensor whose
spec contains an anonymous leaf. The `inline` option's documentation states the rule.
The same registration contract binds every surface that declares inline sensors,
user-defined libraries included.

## Scope

Core language, target-agnostic: the brain parser, expected-type checking, tile
suggestions and the consistency oracle, sentence projection, and the editor's
candidate strip. No compiler-emission, runtime, or VM change: the action calling
convention and the compiled call shape are untouched.

## Deferred

- **Anonymous arguments on inline calls** - a bare expression argument after an inline
  head is ambiguous with the enclosing expression; admitting it needs an explicit
  delimiter design, and parentheses already express every such call today via a
  statement-level sensor in operand position.
- **Inline actuators** - actuators produce no value; nothing to embed. Revisit only if
  a value-returning actuator form ever exists.
- **Migrating existing non-inline sensors** - sensors kept non-inline solely because
  they take arguments can become inline once this lands; which ones do is a
  per-sensor product decision, made sensor by sensor, not a blanket flip.

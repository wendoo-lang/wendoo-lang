---
title: shapers (signal and value shapers)
status: Accepted
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-08-13
updated: 2026-12-19
---

# Spec: shapers (signal and value shapers)

A core, target-agnostic tile-language feature: a tile category for transforming a rule's
firing signal and the typed values rules compute with.

## What a shaper is

A **shaper** is a **unary transform placed after the signal or value it reads**. Each
shaper declares what it reads and what it produces -- a **bit** (the upstream's
truthiness, or presence for a presence-gated upstream) or a **typed value**:

| Reads | Produces | Built-ins |
| - | - | - |
| bit | bit | `invert`, `once`, `latch`, `toggle`, `nth`, `sustained`, `linger`, `cooldown` |
| value | value | `mapped`, `smoothed`, `changed`, `threshold` |
| bit | value | `ramp`, `count` |

A **bit-producing shaper** post-processes the rule's firing signal: it forms the trailing
chain of a WHEN, and the rule fires on the final signal of the chain. A **value-producing
shaper** transforms a value in place: its output replaces its operand's value for whatever
encloses it -- an operator, an actuator argument slot, or the WHEN boundary itself.

```
WHEN  <signal expression>  [<bit shaper> ...]   ->  rule fires on the final signal
```

Examples:

```
WHEN gesture tilt-left toggle             // each tilt-left toggles a held on/off bit
WHEN logo pressed latch                   // a press goes true and the latch holds it
WHEN gesture shake once                   // fire once per shake (a single-tick pulse)
WHEN see carnivore invert                 // fires while NOT seeing a carnivore
WHEN distance smoothed 500ms < 20         // the comparison reads the smoothed value
WHEN distance < 20 sustained 1s           // the whole condition, held for a second
DO set-brightness light-level mapped from 0 to 255 as 0 to 9   // an actuator argument, remapped
```

Category properties:

- **Declared domains.** A shaper's read domain and produce domain are declared, not
  inferred. A value-reading shaper declares its input type and a value-producing shaper
  its output type, and the two may differ: `changed` and `threshold` read a number and
  produce a Boolean.
- **Position legality derives from the domains.** A bit-producing shaper transforms the
  rule's firing signal, so it is valid only as the trailing chain of a WHEN. A
  value-producing shaper transforms a value, so it is legal wherever a value of its input
  type is legal: on the WHEN side, in DO-side actuator arguments, and inside expressions
  on either side. Asynchrony does not change legality: an asynchronous shaper is legal
  wherever a synchronous shaper of the same domains is, as an asynchronous sensor or
  operator is legal wherever its synchronous counterpart is.
- **Binding.** A value-producing shaper binds postfix to the immediately preceding
  operand, tighter than any binary operator -- the same maximum-precedence postfix
  binding accessors use, except after an argument value (see the next bullet). A
  bit-producing shaper binds to the complete WHEN expression.
  Both of these are legal, and they parse differently:
  `WHEN distance smoothed 500ms < 20` applies `smoothed` to `distance` and compares
  the smoothed value; `WHEN distance < 20 sustained 1s` applies `sustained` to the whole
  comparison. The trailing chain is bit-only: once a bit-producing shaper appears,
  every following tile of the side must be a bit-producing shaper (or its arguments).
  One consequence is intentional: a bit-producing shaper cannot apply to one operand of
  a boolean expression (`sustained` on the left conjunct alone is not expressible); the
  composition path for per-conjunct shaping is a child rule.
- **Binding after an argument value.** An argument value of a sensor or shaper call is
  an arithmetic expression, and a shaper tile ends it (see Arguments). A value-producing
  shaper that follows an argument value therefore closes that call, as a comparison
  does, and binds to the call's result, never to the value or to an operand inside it;
  an arithmetic operator after the value extends the value instead. Here a shaper
  differs from an accessor, which binds to the last operand of the value. Therefore
  `distance smoothed 1s changed by 5` applies `changed` to the smoothed distance,
  not to `1s`. An actuator's argument values are ordinary expressions, in which a
  shaper binds to the operand it follows:
  `DO set-brightness light-level smoothed 2s` smooths `light-level`, the actuator's
  anonymous argument, and the same holds for a parameter's value. An argument value is
  shaped through a variable set in an earlier rule, or with parentheses.
- **Transforms, does not originate.** A shaper operates on the signal or value it is
  given; with no preceding signal or operand it is invalid (it cannot be the sole WHEN
  element). This includes a child rule whose WHEN holds only a shaper: the empty-WHEN
  ancestor fall-through supplies a rule's WHEN *result*, not its firing signal, so a
  shaper cannot transform an ancestor's signal and an empty-WHEN-plus-shaper child is
  invalid. Tiles that produce a signal from nothing are signal sources -- sensors, not
  shapers (see Relationship to signal sources).
- **Unary on its signal** (one signal or value in, one out) - and a shaper **may also
  take its own arguments** (modifiers, parameters, bare values), distinct from the
  signal (see Arguments).
- **Chainable (pipeline).** Bit-producing shapers compose left-to-right as the trailing
  chain; order is significant and there is no chain-length cap. Value-producing shapers
  chain by postfix stacking (`distance smoothed 1s changed by 5`), each consuming
  the previous output, type-checked pairwise. Each chain position is its own call site:
  two `toggle` shapers in one chain hold two independent bits, and two `count` call
  sites count independently.
- **May be stateful** (per call site): `once`/`latch`/`toggle` keep a bit or two; `nth`
  keeps a count and a level; the timing shapers keep timestamps; `smoothed`, `changed`,
  `threshold`, `ramp`, and `count` keep a scalar or two; `invert` and `mapped` are
  stateless. Each shaper defines when its state resets (see State lifecycle).
- **Synchronous unless declared asynchronous.** A synchronous shaper evaluates within the
  think it is sampled on and never parks. An asynchronous shaper parks its rule's fiber at
  its own position until its result settles; the rule then resumes at that point with the
  produced signal -- exactly what an asynchronous sensor in a WHEN or an asynchronous
  operator in an expression does (see Evaluation cadence for what a parked rule
  observes). Either way the WHEN side samples its signal on the thinks it evaluates;
  time-dependent behavior is expressed by the timing shapers sampling the current time,
  and completion-driven behavior is ordinary rule sequencing (an awaited actuator or
  asynchronous shaper parks only its own rule's fiber; the actions and child rules after
  it run on completion while other rules continue concurrently).

## The signal model

The WHEN side evaluates to a **value**; truthiness - or presence, for presence-gated
sensors - is applied at the WHEN boundary, and the rule's **WHEN result** captures the
pre-truthiness value. Bit-producing shapers insert **between the expression's value and
that boundary**: each consumes the upstream signal (the value together with its
truthiness/presence) and produces the chain's next signal. The final signal decides
whether the rule fires. Value-producing shapers insert **inside the expression**: each
consumes its operand's value, and its output replaces that value for whatever encloses
it.

### The firing bit of a shaped WHEN

A rule whose WHEN ends in a trailing bit chain fires on the chain's final bit. A rule
whose WHEN root ends in value-producing shapers re-derives its firing bit from the final
output at the ordinary WHEN gate:

- A **Boolean output** (`changed`, `threshold`) is a computed condition and gates on
  truthiness, with an absent output reading as not firing -- exactly as a comparison
  does.
- A **non-Boolean output** on a WHEN root that is a bare presence-gated sensor plus
  postfix shapers (no operators) keeps the sensor's presence gating, applied to the
  output. Everywhere else a non-Boolean output gates on truthiness, exactly as the
  unshaped value would.

The gate runs where the final signal or output becomes available: on the think the WHEN
is sampled, or, when an asynchronous shaper parked the WHEN, on the think the rule
resumes. The gating rules above are the same in both cases.

### The WHEN result of a shaped rule

For a trailing bit chain:

- On a firing tick where the upstream value is **present as the chain sampled it**, the
  upstream value passes through unchanged as the rule's WHEN result. (`once` fires on the
  rising edge - a tick on which the value is present - so the value is delivered.)
- Across an asynchronous shaper in the chain, the pass-through value is the upstream
  value as sampled before the rule parked. A parked fiber keeps its operand stack, where
  the upstream value waits below the chain's bit, so the value survives the park, and
  nothing upstream re-samples on resume; no other value exists to deliver.
- On a firing tick with **no upstream value in the chain's sample** - a held `latch`
  after the input fell, an `invert` firing because nothing is there - the WHEN result
  is **absent**.
- A bit-producing shaper therefore **preserves the upstream result type, weakened to
  maybe-absent**. A consumer that declares a required WHEN-result type is compatible
  with a shaped WHEN exactly when it is compatible with the upstream type. It receives
  nothing on a firing tick with no upstream value; a chain of `invert` alone fires on no
  other tick.

For value-producing shapers:

- When value shapers end the WHEN root, the rule's WHEN result is the final output, and
  the **WHEN result type is the shaper's output type**. A required-result consumer is
  judged against that type.
- The output is absent exactly when the shaper's input value is absent (see Absent
  values), so the result weakens to maybe-absent exactly when the operand's value does.
  A bit-reading value producer (`ramp`, `count`) always produces a value.
- A trailing bit chain after value shapers applies the bit-chain rules above to the
  expression's final value, as with any expression.

### Absent values

A value-reading shaper is not invoked on an absent upstream value: its output is absent
and its state is unchanged, so absence passes through a value chain untouched. This holds
for an asynchronous value-reading shaper too: an absent input is not dispatched, so it
does not park the rule. A bit-reading shaper reads an absent upstream as false.
Downstream, an absent shaper output behaves in an expression exactly as an absent sensor
value does in the same position; no shaper-specific absence rule exists.

## Shapers are regular intrinsics over the action calling convention

Shapers are **regular intrinsics**, not a closed set of fixed native primitives. The
mechanism is the **bytecode-action calling convention** - the same convention conversions
ride: slot-indexed arguments via the core call-spec grammar, per-call-site state keyed by
`callSiteId`, `ctx` access (time, variables), and a body that may be a host function or
bytecode, per shaper. A shaper body has the full capability of the language. The brain
compiler emits each shaper as an action-convention call that consumes its signal and
produces the transformed signal. A shaper is asynchronous exactly when its action
descriptor is: the compiler then emits the asynchronous form of the call
(`HOST_ACTION_CALL_ASYNC` for a host body, `ACTION_CALL_ASYNC` for a bytecode body)
followed by `AWAIT`, through the same action-dispatch emission and the same pair an
asynchronous sensor compiles to, with the await's ordinary semantics: a result already
settled continues in the same think, and a pending one parks the rule's fiber. No new
opcode, for synchronous and asynchronous shapers alike. A VM provides each built-in
shaper's host action and one core host function, which sets the running rule's WHEN
result. A host or a target registers shapers of its own over the same convention (see
Declaring a shaper); the VM that runs that target's brains provides their host actions,
as it provides the target's sensors and actuators. The consumed signal rides the call's
arg buffer ahead of the declared argument slots, so every evaluation's input is recorded
wherever action dispatches are recorded, and a synchronous evaluation's output with it
(see The assistant). A shaper's action descriptor declares its output, which is what
lets the rehearsal summary record the signal a synchronous shaper produced. A
value-producing shaper embeds in an expression exactly as a conversion does. Where a
shaped rule's firing bit diverges from the truthiness of its final value - a trailing
bit chain, or a presence-derived bit - the compiler lowers the bit into the WHEN
expression and delivers the pass-through WHEN result at the head of the DO block through
the core host function that sets the rule's WHEN result; the gate opcodes and their
selection rule are untouched.

The built-ins hold no privilege. The compiler, the picker, the editor and the assistant
read a shaper's declaration and never its name, so a shaper a host registers is placed,
typed, lowered, offered, traced and documented exactly as a built-in is. Because the
convention is bytecode-capable by construction, shapers defined in user code are a
further registration surface over the same convention (deferred; see Deferred).

## Arguments

A shaper **takes arguments just like a sensor does**, declared with the core call-spec
grammar in full (`bag`/`choice`/`optional`/`mod`/`param`, bare values included,
slot-indexed via `mkCallDef`). A value-producing shaper's arguments parse by the
inline-call rules of `docs/specs/inline-action-arguments.md`: arithmetic argument values
(a shaper after one applies to the call's result; see What a shaper is), innermost-first
binding, parentheses to close a call. Among the built-ins, the timing shapers, `nth`,
`smoothed`, and `ramp` take a bare value, and `mapped`, `threshold`, and `changed` take
keyword parameters, each a parameter word followed by its value. A bare value is an
arithmetic expression by the same rule; on a trailing bit-producing shaper it ends at
the next shaper or the end of the side. Directly after a value-producing shaper whose
optional bare value is not placed - `smoothed` or `ramp` with no duration - an infix
operator takes the shaper's result, and an operand or a prefix operator starts the
bare value. An optional parameter declares in its call spec what an empty slot means:
either the `default` the shaper acts on, or that the value is `derived` as the shaper
runs. Nothing substitutes a value into the call: an omitted slot reaches the body as
nil, renders as `nil` in the observable trace, and is left out of the rehearsal
summary's dispatch entry. A shaper's full runtime inputs are: the upstream signal or
value, its own slot-indexed arg buffer, its per-call-site state, and `ctx`. Built-ins
may take no arguments (`invert`, `count`) or some; the mechanism supports them
uniformly.

## Declaring a shaper

Every surface that declares a shaper carries the same facts, and nothing else about a
shaper selects its behavior in the language:

| Fact | Values | Left out |
| - | - | - |
| what it reads | a bit, or a value | required |
| the value it reads | one input type, or the kinds of type it reads (number, Boolean, string, enum) | required of a value reader; a bit reader declares none |
| what it produces | a bit, or a value of a declared output type | required |
| `canRepeat` | the picker offers it again in a run of shapers that already holds it | false |
| its arguments | a call spec in the full grammar (see Arguments) | no arguments |
| synchronous or asynchronous | declared as a sensor declares it | synchronous |
| identity and presentation | a key, from which its tile id follows, and the label, icon, documentation and tags any tile carries | as for any tile |

A shaper that reads a value produces a value. One that declares an input type reads a
value as an argument slot of that type does. One that declares kinds reads a value of a
listed kind as it is, and any other value through a registered conversion to a listed
number, Boolean or string kind.

A shaper tile declares no placement: its position follows from what it produces (see
What a shaper is). It declares no named outputs, provides no capability to other tiles
and requires none, and does not consume the WHEN result.

- **Host registration** (`createHostShaper`, registered with `registerHostShaper`): a
  host or a target declares the facts above with a body and the stable ids every host
  action carries, an action id and a function id from the target's ranges, never changed
  or reused. The body receives the context and the argument buffer. Element 0 of the
  buffer is the signal: a Boolean for a bit reader, the value read for a value reader,
  never nil. The declared slots follow it. The body returns a Boolean when the shaper
  produces a bit, and a value of its output type, or nil for nothing, when it produces a
  value; an asynchronous body settles its handle with the same result. The body may
  carry the page hooks a host sensor's body carries.
- **User code** (`Shaper({...})`; deferred, see Defining shapers in ts-code): the read
  and produce domains follow from `input` and `output`, and `canRepeat` is a config
  member written as a boolean literal.
- **A tile catalog carried as data**: a shaper's tile entry carries what it reads and
  produces, its input type or kinds, its output type, its argument grammar, and
  `canRepeat`, written only when true.

### What binds a registered shaper

Every rule this spec states for the category binds a registered shaper as it binds a
built-in, by its declaration:

- **Position and binding**, by what it produces: a bit producer in the trailing chain of
  a WHEN side, a value producer postfix after the operand it reads, on either side.
- **The value read** converts to the declared input as an argument's value does. A value
  reader is not invoked on nothing, and a bit reader reads nothing as false (see Absent
  values).
- **The WHEN result**: a bit chain passes the upstream value through on the samples where
  its signal was true, whatever shapers it holds.
- **Arguments** are parsed, typed and passed as a built-in's are: an omitted slot reaches
  the body as nil, and an argument value that evaluates to nothing skips the call.
- **State**: the shaper keeps its state at its call site and decides when it resets (see
  State lifecycle).
- **Cadence, asynchrony, enforcement, the picker, the assistant and the trace** are as
  their sections say: the dispatch of a registered shaper is recorded as any shaper's
  is, the signal it consumed first.

Core provides the duration argument the timing built-ins take and its conversion to
milliseconds. A registered shaper that takes a duration uses both, so a duration reads
the same on every shaper: a number of seconds, converted by the same rounding.

## Built-in shapers

The calling convention is the substance; each built-in is small. The core set has four
families.

**Logic, edge, and memory** (bit to bit):

- **`invert`** - stateless logical NOT of the signal (fires while the input does not).
  ```
  WHEN see carnivore invert DO walk       // walks on every think no carnivore is in view
  ```
- **`once`** - a one-shot monostable: **fire once** when the input goes true - a
  single-tick pulse on the rising edge, then false until the next rising edge. Converts a
  level into a fire-once edge. After a reset the previous level is false, so an input
  already true on the first sample is a rising edge and fires at once. Per-call-site
  state (the previous input level). The state resets when the page activates.
  ```
  WHEN button A pressed once DO switch-page 2   // one switch per press, however long held
  ```
- **`latch`** - **hold**: true once its input has been true on any sample since the
  reset, and stays true until the page next activates (see State lifecycle); an input
  already true on the first sample therefore holds at once. Per-call-site state (the
  held bit). The state resets when the page activates.
  ```
  WHEN see food latch DO walk     // from the first sighting on this page, walks every think
  ```
- **`toggle`** - **alternate** a held bit on each rising edge (on, off, on, ...): a T
  flip-flop. The bit is off and the previous level is false after a reset, so an input
  already true on the first sample is a rising edge and flips the bit on. Per-call-site
  state (the bit and the previous input level). The state resets when the page
  activates.
  ```
  WHEN button A pressed toggle DO glow    // 1st press: glows every think; 2nd press: stops
  ```
- **`nth [<n>]`** - a **divider**: counts rising edges of its input and produces a
  single-tick pulse on the rising edge that brings the count since its last pulse to
  `<n>` or more, after which the count starts again from zero; it fires on the `n`th,
  `2n`th, `3n`th, ... rising edge. With `<n>` at 1 or below every rising edge fires, so
  `nth 1` is `once`. `<n>` is a bare number and defaults to 2 ("every other"). The
  count is zero and the previous level is false after a reset, so an input already true
  on the first sample is a rising edge and counts as the first. The pulse comes on a
  rising edge, a tick on which the upstream value is present, so the WHEN result
  delivers it, as for `once`. Per-call-site state (the count since the last pulse and
  the previous input level). The state resets when the page activates.
  ```
  WHEN button A pressed nth 3 DO switch-page 2     // the 3rd press on this page switches
  WHEN gesture shake nth DO glow                   // one think of glow on every other shake
  ```

**Timing** (bit to bit) - each takes a single optional duration and samples the current
time; the three are orthogonal (require-before / extend-after / suppress-after):

- **`sustained [<duration>]`** - true only after the input has been **continuously true for
  the duration** (a long-press / held-steady detector): time held is measured from the
  first true sample of the current run, the output is true once it is at or past the
  duration, and an input true on a single sample is held for no time, so it never
  satisfies a positive duration. An input true on the first sample after a reset starts
  the clock at that sample. The duration is in seconds, so a number with no unit is
  seconds, and defaults to 1 second. Per-call-site state (the rising timestamp). The
  state resets when the page activates. This is the general form of per-sensor "held"
  semantics.
  ```
  WHEN logo pressed sustained 2s DO switch-page 2   // a long press switches; a tap does not
  WHEN logo pressed sustained DO glow               // glows once held a second, until release
  ```
- **`linger [<duration>]`** - keep true **for the duration after the last sample on which
  the input was true** (a retriggerable pulse stretcher): true while the input is held
  and for the duration after it falls, with each true sample restarting the window, which
  has ended once the time since the last true sample is at or past the duration. Makes
  momentary events - an impact, a shake - actionable for a window. An input true on the
  first sample after a reset starts the window at that sample. The duration is in
  seconds, so a number with no unit is seconds, and defaults to 1 second. Per-call-site
  state (the last-true timestamp). The state resets when the page activates.
  ```
  WHEN gesture shake linger 3s DO walk   // walks while shaken and for 3s after the shake stops
  WHEN gesture shake linger DO walk      // the same, for 1s after
  ```
- **`cooldown [<duration>]`** - after passing a firing, **suppress for the duration** (a
  rate limit). A firing is a sample on which the input is true. A firing that passes
  makes the output true on that sample; for the duration after it the output is false
  whatever the input does, and the next true sample at or past the duration since the
  passed firing passes. An input that stays true therefore produces one single-sample
  pulse per duration. After a reset no firing has passed yet, so the first firing
  passes. The duration is in seconds, so a number with no unit is seconds, and defaults
  to 1 second. Per-call-site state (the last-passed timestamp). The state resets when the
  page activates.
  ```
  WHEN button A pressed cooldown 2s DO glow        // held: one think of glow every 2s
  WHEN button A pressed once cooldown 2s DO glow   // presses within 2s of a passed one: dropped
  WHEN button A pressed cooldown DO glow           // held: one think of glow every second
  ```

**Value** (value to value, or value to Boolean) - numeric input unless stated:

- **`mapped [from <inLow>] to <inHigh> [as <outLow>] [to <outHigh>]`** - linear remap: an input
  at `<inLow>` reads as `<outLow>`, an input at `<inHigh>` as `<outHigh>`, inputs between
  proportionally, and the output is clamped to the span between `<outLow>` and
  `<outHigh>`, whichever is larger, so a reversed output range inverts the mapping. A
  reversed input range (`<inLow>` above `<inHigh>`) is the same line through the same two
  points, so it inverts the mapping too. An input range of zero width outputs
  `<outLow>`. `from` is optional, and left out, `<inLow>` defaults to 0. The input `to`
  is required and has no default (see Deferred). `as` is optional, and left out,
  `<outLow>` defaults to 0; the output `to` is optional, and left out, `<outHigh>`
  defaults to 1. The parameters may be given in any order, with one constraint, which
  the argument spec expresses as a condition on the input `to`: the output parameters
  (`as` and the output `to`) are valid only once the input `to` has its value, and
  before that they are neither parsed as `mapped`'s arguments nor offered by the picker.
  The two `to` words are distinct parameter tiles, and because the output `to` is valid
  only once the input `to` has its value, at most one `to` is on offer at any position.
  Stateless.
  ```
  WHEN distance mapped from 0 to 100 as 0 to 9 < 3 DO walk   // a 0-9 scale; past 100 reads 9
  DO set-brightness distance mapped from 0 to 100 as 0 to 9  // 0 up close, 9 at 100 and beyond
  WHEN distance mapped from 0 to 100 < 0.5 DO walk           // a 0-1 scale: walks under 50
  WHEN distance mapped to 50 > 0.5 DO walk                   // 0 to 50 onto 0-1: walks past 25
  WHEN distance mapped to 50 from 10 > 0.5 DO walk           // 10 to 50 onto 0-1: walks past 30
  ```
- **`smoothed [<duration>]`** - exponential smoothing over elapsed think time with
  time constant `<duration>`: each sample moves the output toward the input by the share
  of the time constant the elapsed time represents, so a step input settles over a few
  durations and a long gap between samples lands the output near the input rather than
  replaying the gap. The first sample after a reset starts the output exactly at its
  input. The duration is in seconds, so a number with no unit is seconds, and defaults
  to 500 ms. Per-call-site state (the smoothed value and the last sample time). The
  state resets when the page activates.
  ```
  WHEN distance smoothed 500ms < 20 DO walk   // a brief noisy dip barely moves the value
  DO set-brightness light-level smoothed 2s   // brightness eases toward the light level
  WHEN distance smoothed < 20 DO walk         // the same as the first, over 500 ms
  ```
- **`changed`** - produces Boolean: true on a sample whose input differs from the
  previous sample's input, false otherwise, including the first sample after a reset.
  Input is any scalar type (number, Boolean, string, enum), compared exactly, which
  suits discrete values. With the optional **`by <amount>`** parameter (numeric input
  only) the comparison is a deadband against the value last reported true: a sample
  reads true when the input has moved at least `<amount>` from that reference, which
  then becomes the new reference - one firing per `<amount>` of accumulated movement,
  immune to the drift of a continuous signal. In this form too the first sample after a
  reset reads false, and its input is the reference. Per-call-site state (one scalar:
  the previous sample, or the reference). The state resets when the page activates.
  ```
  WHEN button A pressed changed DO glow   // one think of glow on each press and each release
  WHEN distance changed by 10 DO glow     // one think of glow per 10 of movement either way
  ```
- **`threshold [above <rise>] [below <fall>]`** (hysteresis) -
  produces Boolean: goes true when the input reaches `<rise>` or above, false when it
  reaches `<fall>` or below, and holds its side between the two. `above` and `below`
  are each optional and may be given in either order. Left out, `<rise>` defaults to
  0.5 (see Deferred), and `<fall>` is derived as the shaper runs: `<rise>` minus one
  tenth of the magnitude of `<rise>`, so with both left out the band runs from 0.5 down
  to 0.45, and with `<rise>` at zero the band is zero and the shaper behaves as a plain
  at-or-above comparison. `below` may be given alone, with `<rise>` at its default. The
  rise check wins a sample both bounds claim, so bounds that cross degrade to a plain
  at-or-above-`<rise>` comparison. The first sample after a reset takes its side from
  the rise check alone. Per-call-site state (the held bit). The state resets when the
  page activates.
  ```
  WHEN light-level threshold above 60 below 40 DO glow   // glows from 60 up until it falls to 40
  WHEN light-level threshold above 60 DO glow            // glows from 60 up until it falls to 54
  WHEN distance mapped to 100 threshold DO walk          // walks from 50 up until it falls to 45
  ```

**Bit to value** - read the upstream bit, produce a number; the output is never absent:

- **`ramp [<duration>]`** - 0 while the input is false; from a rising sample, the
  fraction of `<duration>` elapsed since it, clamped to 1: a 0-to-1 climb over wall time,
  computed from the think time, that reads 1 once the time since the rising sample is at
  or past the duration. An input true on the first sample after a reset starts the
  climb at that sample. The duration is in seconds, so a number with no unit is
  seconds, and defaults to 1 second. Per-call-site state (the rising timestamp). The
  state resets when the page activates.
  ```
  WHEN logo pressed ramp 2s > 0.5 DO glow   // glows once held past 1s, until release
  // climbs from 0 to 9 over two seconds of holding the logo; 0 on release
  DO set-brightness logo pressed ramp 2s mapped from 0 to 1 as 0 to 9
  WHEN logo pressed ramp > 0.5 DO glow      // glows once held past half a second
  ```
- **`count`** - the number of rising edges sampled since the last reset, starting at 0.
  The previous level is false after a reset, so an input already true on the first
  sample is a rising edge and is counted: the count reads 1 on that sample.
  Per-call-site state (the count and the previous level). The state resets when the page
  activates.
  ```
  WHEN button A pressed count >= 3 DO glow     // glows every think from the third press on
  DO set-brightness button A pressed count     // shows the number of presses on this page
  ```

A pass-through `level` is the identity (the raw signal) and needs no shaper.

## Compositions

The set is kept small by composition; these idioms are part of the design, not accidents:

- **Falling edge**: `invert` then `once` fires once when the signal *ends*
  (`WHEN button A pressed invert once` - on release). It also fires once at activation
  when the signal is absent then: `invert` is true on that first sample, and `once`
  fires on it. The strict form, which fires only on a release, is two rules:
  ```
  WHEN button A pressed latch
      WHEN button A pressed invert once DO ...
  ```
  The parent fires on every think from the first sample on which the button is pressed.
  The child evaluates only on the thinks its parent fires, so its `once` takes its first
  sample on a think the button is pressed, where `invert` is false, and its first firing
  is the release that follows.
- **Until**: `latch` then `invert` is true *until the first occurrence*
  (`WHEN see food latch invert` - while food has never been seen this page).
- `toggle` directly after `once` is unchanged (`toggle` is edge-triggered already); the
  chain is legal and the `once` is a no-op: `once` rises on exactly the samples its
  input rises on, an already-true first sample after a reset included, and those rising
  edges are all `toggle` reads. `latch` directly after `once` is plain `latch` for every
  input: the first true sample `latch` would hold on is either the first sample after a
  reset or follows a false sample, and `once` fires on both.
- **De-noised change**: `smoothed <duration> changed by <amount>` reports
  meaningful movement in a noisy reading: `smoothed` tames jitter and the deadband turns
  drift into one firing per `<amount>` of accumulated change. Over a continuous signal,
  `changed by` is the form to reach for - bare `changed` compares exactly and a
  continuous signal moves on nearly every sample, a smoothed one included.

The combinations below are the ones authors are likely to try. Each follows from the
definitions above; `walk-toward` stands for any actuator that reads the WHEN result.

**Order matters.**

- `WHEN button A pressed sustained 1s once` fires once, one second into each long press;
  `sustained once`, with the duration left out, is the same rule.
  Reversed, `once sustained 1s` never fires: `once` is true for a single sample, so
  `sustained` never sees its input held for a second.
- `WHEN see food latch once` fires once per page, at the first sighting - on the first
  think when food is already in view at activation. `once latch` is plain `latch`
  (above).
- `WHEN button A pressed toggle once` fires one think on the 1st, 3rd, 5th, ... press:
  each press that turns the bit on, a press held at activation counting as the 1st.
  `once toggle` is plain `toggle` (above).
- `WHEN see food invert sustained 5s` fires once food has been out of view for five
  seconds, until it is seen again; with no food in view at activation, the five seconds
  start then. `WHEN see food sustained 5s invert` fires on every think except once food
  has been in view for five continuous seconds - so it fires during the first five
  seconds of every sighting.
- `WHEN see food latch invert` is the until idiom. `WHEN see food invert latch` fires on
  every think once food has been out of view on any sample since activation, so it is
  quiet only while food has stayed in view since the page activated.
- `WHEN button A pressed once cooldown 2s` passes a press and drops the presses in the
  two seconds after it; a dropped press does not extend the window. Reversed,
  `cooldown 2s once` keeps firing every two seconds while the button is held: `cooldown`
  already emits single-sample pulses and `once` passes each.

**Stretching pulses.**

- `WHEN logo pressed sustained 1s linger 2s` acts from one second into a long press until
  two seconds after the logo is released.
- `WHEN button A pressed nth 3 linger 2s` acts for two seconds from each third press;
  a sixth press inside those two seconds restarts the window.

**Rate and counting.**

- `WHEN button A pressed cooldown 2s` fires one think when a press begins and one more
  every two seconds while it is held. A press that begins inside the two seconds after a
  passed firing fires when the window ends, if the button is still held then.
- `WHEN button A pressed count = 3` fires on every think from the third press until the
  fourth, not once; `count = 3 once` fires a single think, on the third press, and
  `count >= 3` keeps firing until the page next activates. A press held at activation
  counts as the first.
- `once` before `count` changes nothing: `count` already counts rising edges.
- `WHEN button A pressed nth 2` fires one think on the 2nd, 4th, 6th, ... press;
  `toggle once` fires on the other half, the 1st, 3rd, 5th, ... (see Order matters).
- `WHEN button A pressed sustained 1s nth 2` fires one think on every other long
  press, one second into it; a press released before a second is not counted.
  Reversed, `nth 2 sustained 1s` never fires: `nth` pulses for a single sample.

**Value chains.**

- `WHEN distance smoothed 500ms < 20 sustained 1s` fires once the smoothed distance
  has stayed under 20 for a second: `smoothed` rides out noise in the reading,
  `sustained` rides out a brief dip of the smoothed value.
- `WHEN distance changed by 10 linger 2s` acts from each 10 of movement until two
  seconds after the most recent one.
- `WHEN light-level >= 60` flickers on and off while a noisy reading hovers near 60;
  `WHEN light-level threshold above 60 below 40` goes true at 60 and holds until the
  reading falls to 40, so hovering does not flicker it.
- `WHEN distance mapped to light-level smoothed 1s > 0.5` smooths the mapped
  distance, not `light-level`: both readings type-check, and a shaper after a parameter
  value applies to the call's result (see What a shaper is). By the same rule, in
  `WHEN distance threshold above light-level smoothed 1s` the `smoothed` applies to
  `threshold`'s Boolean output and is rejected as a type mismatch; it does not smooth
  `light-level`.
- `DO set-brightness logo pressed ramp 2s * 9` climbs from 0 to 1 over 18 seconds:
  `* 9` extends the bare duration, so it lengthens the duration and does not scale the
  ramp. Scaling is written with the other operand first,
  `DO set-brightness 9 * logo pressed ramp 2s`, or with `mapped`.
- `DO set-brightness logo pressed ramp 2s mapped from 0 to 1 as 0 to 9` in a rule
  with no WHEN climbs each time the logo is held. Under `WHEN see food` the same
  argument samples only on the thinks food is in view (see Evaluation cadence): a
  release and re-press made while no food is in view never reach `ramp`, so the climb
  continues from the earlier press instead of starting again from 0.
- `WHEN see food DO set-brightness button A pressed count` misses presses: the argument
  samples only on the thinks food is in view, so a press that begins and ends while no
  food is in view never reaches `count`. Without the WHEN it counts every press.

**Pages.**

- With `WHEN button A pressed once DO switch-page 2` on page 1 and
  `WHEN button A pressed once DO switch-page 1` on page 2, the two rules hand the page
  back and forth while the button is held, with or without `once`: the rule on the newly
  active page takes its first sample with the button still held, and `once` fires on
  it. The form that switches once per press is two rules on each page:
  ```
  WHEN button A pressed invert latch
      WHEN button A pressed once DO switch-page 2
  ```
  with `switch-page 1` on page 2. The parent fires on every think from the first sample
  on which the button is up. The child evaluates only on the thinks its parent fires,
  so its `once` takes its first sample with the button up and fires on the next press.
  A button still held from the press that switched pages keeps the parent quiet until
  it is released.
- With food already in view when the page activates, `WHEN see food once` fires on the
  first think and then waits for food to leave view and return, while
  `WHEN see food latch` fires on every think from the first. A button held at activation
  and kept held fires `WHEN button A pressed sustained 2s` two seconds after activation.

**The WHEN result.**

- `WHEN see food sustained 1s DO walk-toward` delivers the food: `sustained` fires only
  while it is present.
- `WHEN see food latch DO walk-toward` keeps firing after the food leaves view, and
  `walk-toward` then receives nothing.
- `WHEN see food invert DO walk-toward` fires exactly when no food is present, so
  `walk-toward` receives nothing on every firing.

**Combinations that do nothing useful.**

- Repeating `once` or `latch` adds nothing, and `invert invert` cancels out.
- `once` on either side of `nth` adds nothing: `once nth 3` and `nth 3 once` are
  both `nth 3`. `once` rises exactly when its input does, and `nth`'s pulses are
  single samples with a false sample between any two, so `once` passes each.
- `WHEN button A pressed once invert` fires on every think except the one think of each
  press.
- `once sustained <duration>` never fires (see Order matters).

## State lifecycle

**Each shaper decides what state it keeps at its call site and when that state resets.**
The reset is part of a shaper's definition, as what it does with its first sample after a
reset is: a shaper may keep its state for as long as its brain runs, or clear it at any
of the page hooks an action's body has. The category has no lifecycle rule of its own,
and the reset one shaper has is no rule for another. Each built-in's entry states its
own (see Built-in shapers), and a shaper's documentation says when its state resets (see
The assistant).

A page activates when the brain starts on it and when the brain arrives at it from
another page. Restarting the active page, which a switch to the page already active
does, is not an activation: no page hook runs, so a shaper that resets when its page
activates keeps its state across a restart.

A shaper a host registers keeps its call-site state until its body clears it, as any
host action does. A body that resets when its page activates clears its state in its
page-entered hook.

A `latch` holds until its page next activates; a duration/clear parameter is deferred
design (see Deferred).

Page exit cancels a rule parked on an asynchronous shaper exactly as it cancels any
parked rule fiber, through the page's cancellation cascade; the shaper's later settlement
reaches nobody, and re-entry starts the rule clean, with the state of its shapers as each
shaper's own reset leaves it.

## Evaluation cadence

A shaper samples on each evaluation of its enclosing expression, and only then:

- In the trailing chain and at the WHEN root, that is every think the rule's WHEN
  evaluates.
- Inside a short-circuited operand - `and` and `or` evaluate their right operand only
  when the left leaves the outcome open - it is only the thinks that operand evaluates.
- On the DO side, it is only the thinks the rule fires: an actuator-argument shaper
  samples nothing while its rule is quiet.
- Inside a loop body, it is once per iteration; evaluations within one think share the
  think's time.

A shaper observes its input only at its samples: a transition that comes and goes between
two samples is unobserved, so an edge-reading shaper counts only sampled transitions.
Time-dependent shapers compute from the think time, never from a sample count, so a gap
between samples advances them by the elapsed time in one step. Plainly: a DO-side
`smoothed` does not replay the quiet period - its next sample moves toward the input by
the whole elapsed time at once - and a DO-side `ramp` reports the share of wall time
elapsed since its rising sample, whether or not the rule fired in between.

An asynchronous shaper is invoked on exactly the evaluations above, and each invocation
whose result is pending parks its whole rule, so it shapes the cadence of every other
position in that rule:

- **Nothing in a parked rule samples.** While the shaper is pending, no position of the
  rule evaluates: not upstream of the shaper, not downstream of it, not on the DO side.
  Input changes during the wait are missed, not queued, as for any parked rule.
- **Resume timing.** The rule resumes in the first round after the shaper's result
  settles, never in the think it parked: on the following think when the result settles
  while a think runs, and on the next think when it settles between thinks. A host body
  whose result settles between thinks therefore resumes its rule on the following think.
  A bytecode body runs in a fiber of its own that joins the next round, so an
  asynchronous shaper with a bytecode body parks its rule on every invocation, even one
  on which its body awaits nothing, and resumes it no earlier than the second think
  after the invocation.
- **The signal on resume** is the shaper's produced signal, computed from the input it
  was handed at invocation; the input is never re-read. The positions after it sample on
  the resume think, with that think's time.
- **Next sample.** The rule's WHEN samples again only when the rule next evaluates under
  the ordinary respawn rules, after the resumed evaluation completes; a rule that resumes
  `k` thinks after it parks samples at most once every `k + 1` thinks.
- **Firing record.** A rule parked in its WHEN has passed `WHEN_START` and not reached
  its gate, so its firing record reads `Evaluating` for the whole wait: an `otherwise`
  rule below it stays quiet, and the gate writes `DidFire` or `DidNotFire` on the resume
  think. A rule parked on a DO-side shaper has passed its gate and retains `DidFire`, as
  a rule parked on an awaited actuator does.
- **Faults.** A shaper result that rejects faults the rule's fiber, as any rejected await
  does, and the rule respawns under the ordinary respawn rules.

## Enforcement

The category rules are compile-time validations, and the picker agrees with the
compiler:

- The compiler rejects, with error-severity diagnostics: a bit-producing shaper anywhere
  but the trailing WHEN chain (the DO side, mid-expression, and the no-preceding-signal
  cases - the sole-WHEN-element and empty-WHEN-child cases); a value-producing shaper
  with no preceding operand or inside a trailing chain; a value-reading shaper whose
  operand type does not match its declared input type, on either side.
- The picker offers a shaper tile only where the compiler accepts it - a bit-producing
  shaper after a complete WHEN signal, a value-producing shaper where the operand it
  binds to (see What a shaper is) is of its input type - and the suggestion-compiler
  consistency oracle covers the category in both directions on both sides.
- **Degraded documents:** degradation is fail-safe for this category only. A rule
  containing an unresolvable (missing-placeholder) or unparseable shaper tile anywhere
  in the rule - WHEN side or DO side - is rejected with an error-severity diagnostic --
  surfaced like every rule diagnostic -- and neither fires nor acts; a shaper silently
  dropping out of a chain or an expression would change semantics, so the category never
  degrades pass-through. Other tile kinds keep the platform's degrade-and-run
  placeholder semantics. Shaper identity is part of the tile id, so a placeholder
  remains recognizable as a former shaper; that is what scopes the escalation to the
  category. A WHEN side left without a compilable signal never evaluates: the rule
  compiles to not fire, not to a partial evaluation.

## Sentence composition

Shapers are first-class in both of the editor's projections: the tile row and the
sentence. The sentence system's invariants bind the category's wording and rendering.
Correct projection is the requirement: each shaper projects as its own word, in tile
order, carrying its span, under the comma invariant, with the forms listed below as its
wordings. Wording quality beyond those forms is not a goal of this spec.

### Word and span

- **Each shaper is one word segment** in the sentence, carrying its tile's span. Its
  label is its name (`sustained`, `cooldown`, `threshold`, ...), which is what its
  candidate chip shows. Its sentence word is its `language.form`, authored separately
  and defaulting to the label, as for any tile. A form may contain spaces ("just once"
  is one segment) but a shaper never owns two segments. Parameter tiles follow the
  same split: the label is the parameter's name (`by`, `above`, `below`, `from`, `to`,
  `as`), and a form is authored only where the sentence word differs.
- A shaper's arguments are their own tiles and their own words, following the shaper's
  word in tile order. On any shaper, a bare value - a duration, or `nth`'s count -
  therefore follows its form directly: the form **ends where the value begins**, and
  the value literal is the next word ("held for" + "1s" reads "held for 1s";
  "smoothed over" + "500ms" reads "smoothed over 500ms"). A keyword parameter is a
  parameter word followed by its value, each its own tile and its own word, as sensors'
  parameters are ("mapped" + "from" + "0" + "to" + "255" + "as" + "0" + "to" + "9").
  Wordings that would place an argument inside a form are not expressible and are not
  used.
- Word order always equals tile order within the side; the caret and change-highlight
  layers depend on it. A value shaper's postfix tile position is exactly its word
  position, so the invariant needs no special case.

### Rendering (clauses with shapers)

- The WHEN projection **splits structurally at the first trailing shaper tile** - the
  first bit-producing shaper: everything before it renders exactly as an unshaped rule
  does (the sensor call through its frame template, or a bare condition), and the
  trailing chain renders after it as suffix words -- each shaper's form plus its
  argument words -- joined by the sentence-shaper glue entry: "When I see a carnivore
  just once, walk." This applies identically to the child-rule (subordinate-clause)
  projection.
- **Value shapers read in place, not as suffixes.** A value-producing shaper's word
  follows its operand's words directly, joined by the ordinary word glue, inside
  whatever slot its operand renders in: a sensor frame's object, the subjectless
  condition, or a DO-side argument phrase. "When distance smoothed over 500ms is less
  than 20, glow." reads the WHEN example above; "..., set the brightness to light-level
  mapped from 0 to 255 as 0 to 9." reads the DO example. No new rendering machinery
  exists for them: they are ordinary words at their tile positions.
- **The comma invariant.** In the sentence, a comma marks a clause boundary and nothing
  else: the trigger/action pivot and the subordinate-clause connective. The typed comma
  is the composer's pivot gesture, and every rendered comma must keep that one meaning.
  Shaper glue is intra-clause: in English it is a space, and no locale's sentence-shaper
  glue entry may introduce a comma; value-shaper joining is the ordinary intra-clause
  word glue under the same rule. Shaper forms are worded to read as adverbial or
  participial phrases so space-joining scans.
- **Negation reads inside the clause, not as a suffix.** `invert` carries a `negates`
  marker in its language metadata. When an invert-class shaper is the FIRST tile of the
  trailing chain, template selection uses the frame's negated variant, and the
  `{negation}` slot is filled by the tile's own word -- so the tile keeps its word
  segment and its span: "When I do not see a carnivore, walk." An invert-class shaper
  NOT at the head of the chain falls back to the suffix reading (negating the whole base
  clause there would misread the semantics -- the `latch invert` "until" idiom);
  plain-but-faithful beats clever-but-wrong.
- Built-in forms ship in the tiles' registration metadata. The built-in wordings are:

  | label (the shaper's name) | form (sentence word) |
  | - | - |
  | `invert` | "not" (routed into the negated frame at chain head; suffix word otherwise) |
  | `once` | "just once" |
  | `toggle` | "on and off" |
  | `latch` | "and stay" |
  | `nth` | "every" (+ count word) |
  | `sustained` | "held for" (+ duration word) |
  | `linger` | "kept for" (+ duration word) |
  | `cooldown` | "at most every" (+ duration word) |
  | `mapped` | "mapped" (+ "to" and any of "from", "as", "to" given, each + its value word) |
  | `smoothed` | "smoothed over" (+ duration word) |
  | `changed` | "changed" (+ optional "by" and amount words) |
  | `threshold` | "rising" (+ optional "above" + bound word, optional "until below" + bound word) |
  | `ramp` | "ramping over" (+ duration word) |
  | `count` | "counted" |

  `threshold`'s `below` parameter is the one parameter whose sentence form differs from
  its tile label: the label is "below" and the form is "until below", so the WHEN example
  in its entry reads "When light-level rising above 60 until below 40, glow."

- Forms carry no leading articles.
- A shaper whose optional bare value is left out reads with its bare completion
  (`language.bare`, e.g. "held for a moment", "every other time" for `nth`, "smoothed"
  for `smoothed`, "ramping" for `ramp`), the same mechanism argument-taking sensors
  use; the rule is complete, not unfinished: "When distance smoothed is less than 20,
  walk." A value-producing shaper's omitted optional keyword parameter contributes no
  word ("When light-level rising, glow."). A required parameter not yet placed
  (`mapped`'s input `to`) leaves the rule incomplete, and the shaper reads with its bare
  completion until it is placed.

### Input (composing a shaped rule)

- The candidate strip is oracle-driven, so shapers are offered exactly where the
  compiler accepts them: a bit-producing shaper after a complete signal on the WHEN
  side, and a value-producing shaper wherever the operand it binds to is complete and of
  its input type, on either side -- at append, insert, and replace positions, including
  mid-chain.
  Shapers group under their own "Shapers" heading, ordered after Sensors.
- A shaper is typed by its name: the composer matches typed text against the label its
  chip shows, as for every tile, never against the form. It commits like any word
  (Enter takes the top candidate; Space takes an exact or unique-prefix match); tapping
  the chip is the same commit. Chains compose by typing successive shaper names, and a
  parameter is typed by its name the same way. A duration, when given, is
  typed as a formatted number ("1s", "500ms"), minting the literal that reads back as
  typed.
- While shapers are offerable on the WHEN side the composition stays there; the comma
  pivots to DO as usual, and the period settles the sentence. Both gate on the completed
  rule parsing cleanly, so a complete shaper chain parses with zero diagnostics.

### Selection and editing

- Each shaper word is a caret element; the gap before it inserts, tapping the word arms
  replace (the strip opens filtered to that position's valid tiles), and
  backspace/delete remove the tile through the normal command path. Chained shapers are
  individually selectable and replaceable; nothing special-cases repeats.
- Diagnostics do not render in the sentence; they surface on the tile row as badges. A
  missing (unresolvable) shaper reads by its fallback label in the sentence while the
  rule, per Enforcement, neither fires nor acts.

### Localization

Shaper forms localize under the tile-label context like every tile word; the
sentence-shaper glue and any negated-variant selection reuse the existing sentence
template entries. No shaper-specific localization machinery exists.

Negation localizes at two levels. The head-of-chain reading is a whole per-locale
negated template with a movable `{negation}` slot, so each language places (or
circumfixes) its negation freely -- glue may carry a fixed part (French "ne" in glue,
"pas" in the slot), and a language whose negation is morphological renders the negated
template periphrastically. The non-head suffix reading is a program marker in every
locale, not grammatical negation; a locale for which the trailing marker would mislead
(not merely read stiffly) resolves it through a projection-side reading for that
position, the same seam that separates typed handles from rendered readings elsewhere.

## The assistant (client-side considerations)

The assistant authors and inspects brains through the same client surfaces the person
uses: the catalog the app serves, the editor's validation, and the rehearsal machinery.
Shapers join each of those surfaces as a first-class citizen; the binding rule for the
category is that the assistant learns shapers from **registration data and structured
diagnostics**, never from per-shaper prose maintained by hand on the service side.

- **A first-class tile kind in the served catalog.** Shapers carry their own tile kind,
  and every client surface that switches over tile kinds treats it exhaustively: the
  catalog digest renders shaper tiles with their registration-sourced grammar (call
  spec, read/produce domains, sentence form) under their own category, the description
  extraction serves their docs like any tile's, and each app's tile visuals map the kind
  deliberately. A shaper tile rendering through a default or fallback arm is a defect,
  not a degradation.
- **Grammar reaches the assistant from registration.** The position rules the compiler
  enforces -- the read and produce domains, the input and output types, postfix or
  trailing placement, chainable with significant order, own modifiers, parameters, and
  bare values, with each parameter's declared `default` or `derived`, `unit`, and
  `range` -- travel to the assistant through the same registration data that drives the
  picker.
  What the picker knows, the served catalog states; no shaper ships whose placement
  rules exist only as compiler behavior the assistant must discover by refusal.
- **Validation parity extends to the assistant's tools.** Enforcement's "the picker
  agrees with the compiler" binds three surfaces, not two: the candidate strip, the
  tile suggestions served to the assistant, and proposed edits are all judged by the
  same oracle and the same compile-time validations, so they cannot disagree about
  where a shaper is legal. No shaper-specific proposal operation exists: shapers
  place, replace, and delete through the ordinary tile edit operations, at any chain
  position on either side.
- **Refusals teach.** Each category diagnostic -- a bit shaper off the trailing chain, a
  value shaper with no operand or a mismatched input type, no preceding signal
  (including the empty-WHEN child case), an unresolvable shaper tile -- is a stable
  structured code, and a refused edit carries the code with the offending rule and tile
  identified. The assistant repairs against the code; it never has to rediscover a
  category rule by experiment.
- **Descriptions carry the un-derivable facts.** A shaper's name does not reveal its
  semantics, so each built-in's documentation leads with the facts no reader can
  derive: what it reads and produces, whether it acts on edges or levels, that its
  state is per call site, when its state resets, what it does with its first sample
  after a reset, what each parameter measures and what it means when left out, and that
  chain order matters. The composition idioms
  (falling edge is `invert` then `once`; until is `latch` then `invert`; de-noised
  change per Compositions) are documented alongside the built-ins rather than
  left to be re-derived per session.
- **Traces show every chain position.** A shaper evaluation is an ordinary action
  dispatch, so the observable trace and the rehearsal summary record, for each
  evaluation, the signal it consumed and, for a synchronous shaper, the signal it
  produced -- the trace as the dispatch's argument and result values, the rehearsal
  summary as its per-think dispatch entries. An asynchronous shaper's dispatch is
  recorded when its body is invoked: its trace line carries the consumed signal and the
  `async` marker, never the settled result (the settlement is not itself a line), and
  its rehearsal-summary entry carries the consumed signal, how the call ended, and the
  thinks it took to settle, never the produced value, while each think it ends parked
  lists the rule as waiting. Its produced signal is read downstream instead: as the
  consumed signal of the next chain position's dispatch, and from the dispatches and the
  gate of the rule after it resumes. A rule held quiet by `cooldown`, or not yet
  satisfied by `sustained`, is therefore readable from the run: the upstream dispatch
  shows the input alive, and the shaper's own dispatch shows the chain holding it back.
  The assistant diagnoses a quiet rule from the recorded chain positions instead of
  concluding the sensor is broken. No shaper-specific trace line kind exists.
- **Scenario staging exercises the category honestly.** Edge-triggered shapers
  (`once`, `toggle`, `count`, `nth`) are verified only by staged transitions -- a level
  that changes mid-run -- not by a level held for the whole scenario; and any scenario
  asserting a timing shaper's behavior runs past the shaper's duration, never staged
  exactly on the boundary. A rehearsal window shorter than a `cooldown` or `sustained`
  duration, or than an asynchronous shaper's wait, makes a working rule look dead; a run
  that ends while the rule is parked lists the rule as waiting and the shaper's call as
  pending, which tells the wait apart from a rule that never fired.

## Relationship to signal sources

Signal sources -- `wave`, `noise`, timers -- originate signals: value-bearing sensors
that compute from time and their own parameters rather than from the world. They stand
wherever a value-bearing sensor stands, and shapers apply to them as to any sensor.
"Transforms, does not originate" remains the category boundary: a tile that produces a
signal from nothing is a source, and a source is a sensor, never a shaper. Sources are
specified in their own right, not here.

## Relationship to per-sensor edge/level modifiers

Shapers subsume the per-sensor edge/level question: every sensor emits its one natural
(level) signal and `once`/`latch`/`toggle`/`invert` handle triggering uniformly. This
overlaps the button `held`/`pressed` modifiers. Stance: **coexist** - per-sensor modifiers
for ergonomics, shapers for power - with **canonical** (shapers as the one mechanism, one
signal per sensor) as the north star.

## Scope

Core language, target-agnostic, and a shared-surface feature for **both product apps**
(the micro:bit product and the sim/game product): brain compiler + language service +
editor tile category + the built-in intrinsics on each platform's runtime + the
registration surface through which a host adds its own. Independent of the
device-surface work; sensors ship with their natural signal and shapers layer on.
Inline action arguments (`docs/specs/inline-action-arguments.md`) is a prerequisite:
value shapers' arguments parse by that grammar, so it lands first.

State size on the micro:bit runtime: every core shaper holds at most a scalar or two per
call site (`smoothed` a value and a timestamp, `count` a number and a level, `nth` a
count and a level, `threshold` a bit, `ramp` a timestamp, `mapped` nothing). `changed`
holds one previous sample - in its `by` form, one reference value - which is why its
input is limited to scalar types: the sample stays bounded and its comparison
well-defined. The first non-scalar state the category would take on is the buffer of
past samples that shifting a number later needs, and it is deferred (see Deferred).

A pending asynchronous shaper holds an async handle, which counts against the
`maxHandles` cap the VM contract places on the handle table (see Limits); at the cap its
dispatch backpressures, parking the rule to retry on a later think, as any async dispatch
does. An asynchronous shaper with a bytecode body also runs that body in a fiber while
pending, which counts against the profile's `maxFibers` cap.

## Defining shapers in ts-code (deferred surface; shape specified now)

User code defines a shaper the way it defines sensors, actuators, and conversions: a
`Shaper({...})` config, registered over the same action convention as the built-ins. The
read and produce domains follow from the declared types: a config declaring neither
`input` nor `output` is bit-to-bit, a config declaring `output` alone is bit-to-value,
and a config declaring both is value-reading. One example per domain pair:

```ts
// bit -> bit
let lastSignal = false;
let settled = false;
let changedAt = 0;

export default Shaper({
  name: "debounce",
  icon: "wave-square",
  docs: "Passes the signal only after it has held steady for the window.",
  args: [param("window", { type: NumberType })],
  onSignal(ctx: Context, signal: boolean, args): boolean {
    if (signal !== lastSignal) {
      lastSignal = signal;
      changedAt = ctx.time;
    }
    if (ctx.time - changedAt >= (args.window ?? 0)) {
      settled = signal;
    }
    return settled;
  },
});
```

```ts
// value -> value
export default Shaper({
  name: "rounded",
  docs: "The value rounded to the nearest whole number.",
  input: NumberType,
  output: NumberType,
  onSignal(ctx: Context, value: number): number {
    return Math.round(value);
  },
});
```

```ts
// bit -> value
let risingAt: number | undefined;

export default Shaper({
  name: "held-time",
  docs: "Seconds the signal has stayed true; 0 while it is false.",
  output: NumberType,
  onSignal(ctx: Context, signal: boolean): number {
    if (!signal) {
      risingAt = undefined;
      return 0;
    }
    risingAt ??= ctx.time;
    return ctx.time - risingAt;
  },
});
```

`Shaper` carries the same identity and presentation members as the other tile configs:
the auto-minted stable `id?`, `name`, and optional `label`, `icon`, `docs`, and `tags`,
feeding the picker and the docs panel exactly as they do for sensors and actuators.

- **`canRepeat`** is an optional config member, written as a boolean literal, with the
  meaning Declaring a shaper gives it.
- **`onSignal(ctx, signal, args)`.** The read domain picks the signal parameter's type -
  `boolean` for a bit-reading shaper, the declared input type for a value-reading one -
  and the produce domain picks the return type. A bit-to-bit body never sees the
  upstream *value*: WHEN-result pass-through is runtime machinery (see The WHEN result
  of a shaped rule), so a shaper body cannot violate the result-delivery rules. A
  value-reading body is never invoked on an absent input (see Absent values), so its
  value parameter is never nil. `args` is typed from the shaper's declared arguments, as
  `docs/specs/user-code-argument-types.md` says: every slot is possibly undefined, so the
  author writes no annotation and supplies a default with `??`, as `args.window ?? 0`
  does.
- **Synchronous or asynchronous.** A shaper is asynchronous exactly when `onSignal` is
  declared `async` -- the declaration `async onExecute` makes for a sensor or actuator;
  no other config member declares it. A synchronous `onSignal` returns its output
  directly and never parks. An `async` `onSignal` returns a `Promise` of its output type,
  may `await` the asynchronous APIs available to user code, and, because user code
  compiles to a bytecode body, parks its rule at its position on every invocation (see
  Evaluation cadence). A synchronous `onSignal` that calls an asynchronous API is
  rejected with the diagnostic a synchronous `onExecute` gets for the same call, and a
  `Promise`-returning `onSignal` not declared `async` is rejected with a precise
  diagnostic.
- **State** uses the established user-code scoping: module-level `let` is per-call-site,
  which gives each chain position its own state with no new mechanism. The shaper's
  author decides when this state resets, as the author of a host shaper does. How a
  user-code body resets its per-call-site state on a page event is settled when this
  surface is built.
- Declaration, extraction, ambient typing, and diagnostics follow the same conventions as
  the other user-code tile configs, including a precise diagnostic for any config the
  surface cannot support.
- `language?: TileLanguageConfig` (the `form`/`frame`/`bare` group the other configs
  carry) is part of the surface, wired explicitly into the extractor with the same
  per-member diagnostics -- a user-defined shaper names its own sentence word.

## Deferred

- **User-defined shapers** - the `Shaper({...})` surface above, covering all three
  domain pairs; the built-ins and host registration ship first and the convention is
  bytecode-capable by construction, so the surface is a registration feature when a real
  library consumer needs it. `debounce` (pass changes only after the signal has held
  steady for a window) is the canonical user-defined example and is deliberately not
  core.
- **`sometimes` / probability** - pass a firing with probability p. High play value, but
  it requires a deterministic seeded random service in the VM contract (both VMs must
  produce identical traces), so it waits on that service existing. A `noise` signal
  source requires the same service, so the two arrive together.
- **`eased`** - easing curves over a value (the tweening counterpart of `smoothed`); a
  small parameterized shaper when a consumer names the curves it needs.
- **`delay <duration>` and `delayed <duration>`** (time shifts) - two ways to move a
  signal later, deferred together so they are designed as one. `delay <duration>` is
  one single-tick firing the duration after a rising edge of its input: an event moved
  later. `delayed <duration>` is the input as it was the duration ago: the whole signal
  moved later. The first is the second applied after `once`. On the firing signal, a
  shift needs only timestamps if it holds one press in flight. On a number it needs a
  per-call-site buffer of past samples -- the category's first non-scalar state --
  sized by the duration over the think interval, or a fixed number of slots at the cost
  of detail. A long duration or a large value cannot be held in the state of a shaper
  that resets when its page activates (see State lifecycle); there the history belongs
  to a source that keeps its own and can be read as of a past time.
  Open, and settled when this entry is taken up: whether one of the two subsumes the
  other, their names, and who holds the history.
- **Context-derived ranges for `mapped`** - of `mapped`'s parameters, a value derived
  from context can become the default only of one that has none: the input `to`, from
  the upstream's declared range. That waits on two things the platform lacks: a declared
  range on a sensor's output value, and compile-time substitution of a derived argument.
  A `mapped` parameter that already has a default (`from`, and the output pair, whose
  context would be the declared range of the parameter slot the mapped value fills)
  keeps it; a derived value there needs its own spelling, so that rules already written
  keep their meaning.
- **Context-derived defaults for `threshold`** - where the upstream declares the range of
  the value it produces, `threshold`'s default bounds are taken from that range in place
  of the fixed 0.5, so that bare `threshold` suits a reading on any scale; how the bounds
  follow from the range is settled when this entry is taken up. Where the upstream
  declares no range, the defaults stay as they are: `<rise>` 0.5, and `<fall>` derived
  from it. It waits on the declared range on a sensor's output value that the `mapped`
  entry names.
- **`latch` duration/clear parameter** - reset-after-a-duration or an explicit clear
  affordance, layered on the page-re-entry base semantics.
- **Iteration-instance state keying** - the language has no per-element iteration. If a
  per-element construct (`each`) lands, per-call-site shaper state must key by call site
  plus iteration instance, which likely touches the per-`callSiteId` state model in the
  VM contract; that keying is specified with the construct, not here.
- **Canonical migration** of per-sensor edge/level modifiers (the button `held`/`pressed`
  rework), per the coexist stance above.

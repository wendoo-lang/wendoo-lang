---
title: shapers (signal and value shapers)
status: Draft
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-08-13
updated: 2026-11-29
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
| bit | bit | `invert`, `once`, `latch`, `toggle`, `sustained`, `linger`, `cooldown` |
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
WHEN gesture tilt-left toggle        // each tilt-left toggles a held on/off bit
WHEN logo pressed latch              // a press goes true and the latch holds it
WHEN gesture shake once              // fire once per shake (a single-tick pulse)
WHEN see carnivore invert            // fires while NOT seeing a carnivore
WHEN distance smoothed < 20          // the comparison reads the smoothed value
WHEN distance < 20 sustained 1s      // the whole condition, held for a second
DO set-brightness light-level mapped 0 255 0 9   // an actuator argument, remapped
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
  on either side.
- **Binding.** A value-producing shaper binds postfix to the immediately preceding
  operand, tighter than any binary operator -- the same maximum-precedence postfix
  binding accessors use. A bit-producing shaper binds to the complete WHEN expression.
  Both of these are legal, and they parse differently:
  `WHEN distance smoothed < 20` applies `smoothed` to `distance` and compares the
  smoothed value; `WHEN distance < 20 sustained 1s` applies `sustained` to the whole
  comparison. The trailing chain is bit-only: once a bit-producing shaper appears,
  every following tile of the side must be a bit-producing shaper (or its arguments).
  One consequence is intentional: a bit-producing shaper cannot apply to one operand of
  a boolean expression (`sustained` on the left conjunct alone is not expressible); the
  composition path for per-conjunct shaping is a child rule.
- **Transforms, does not originate.** A shaper operates on the signal or value it is
  given; with no preceding signal or operand it is invalid (it cannot be the sole WHEN
  element). This includes a child rule whose WHEN holds only a shaper: the empty-WHEN
  ancestor fall-through supplies a rule's WHEN *result*, not its firing signal, so a
  shaper cannot transform an ancestor's signal and an empty-WHEN-plus-shaper child is
  invalid. Tiles that produce a signal from nothing are signal sources -- sensors, not
  shapers (see Relationship to signal sources).
- **Unary on its signal** (one signal or value in, one out) - and a shaper **may also
  take its own arguments** (modifiers + parameters), distinct from the signal (see
  Arguments).
- **Chainable (pipeline).** Bit-producing shapers compose left-to-right as the trailing
  chain; order is significant and there is no chain-length cap. Value-producing shapers
  chain by postfix stacking (`distance smoothed changed by 5`), each consuming the previous
  output, type-checked pairwise. Each chain position is its own call site: two `toggle`
  shapers in one chain hold two independent bits, and two `count` call sites count
  independently.
- **May be stateful** (per call site): `once`/`latch`/`toggle` keep a bit; the timing
  shapers keep timestamps; `smoothed`, `changed`, `threshold`, `ramp`, and `count` keep
  a scalar or two; `invert` and `mapped` are stateless. State lifecycle is uniform (see
  State lifecycle).
- **Synchronous.** A shaper evaluates within the think and never parks - no handles, no
  await. The WHEN side is a per-think sampling of the signal; time-dependent behavior is
  expressed by the timing shapers sampling the current time, and completion-driven
  behavior is ordinary rule sequencing (an awaited actuator parks only its own rule's
  fiber; the actions and child rules after it run on completion while other rules
  continue concurrently).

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

### The WHEN result of a shaped rule

For a trailing bit chain:

- On a firing tick where the upstream value is **currently present**, the upstream value
  passes through unchanged as the rule's WHEN result. (`once` fires on the rising edge -
  the tick the value arrives - so the value is present and delivered.)
- On a firing tick with **no current upstream value** - a held `latch` after the input
  fell, an `invert` firing because nothing is there - the WHEN result is **absent**.
- A bit-producing shaper therefore **preserves the upstream result type, weakened to
  maybe-absent**. A consumer that declares a required WHEN-result type is compatible
  with a shaped WHEN exactly when it is compatible with the upstream type - except under
  `invert`, which fires precisely when no value is present, so a required-type consumer
  under `invert` is rejected.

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
and its state is unchanged, so absence passes through a value chain untouched. A
bit-reading shaper reads an absent upstream as false. Downstream, an absent shaper
output behaves in an expression exactly as an absent sensor value does in the same
position; no shaper-specific absence rule exists.

## Shapers are regular intrinsics over the action calling convention

Shapers are **regular intrinsics**, not a closed set of fixed native primitives. The
mechanism is the **bytecode-action calling convention** - the same convention conversions
ride: slot-indexed arguments via the core call-spec grammar, per-call-site state keyed by
`callSiteId`, `ctx` access (time, variables), and a body that may be a host function or
bytecode, per shaper. A shaper body has the full capability of the language. No new opcode
and no VM-contract change: the brain compiler emits each shaper as an action-convention
call that consumes its signal and produces the transformed signal. The consumed signal
rides the call's arg buffer ahead of the declared argument slots, so every evaluation's
input and output are recorded wherever action dispatches are recorded (see The
assistant). A value-producing shaper embeds in an expression exactly as a conversion
does. Where a shaped rule's firing bit diverges from the truthiness of its final value -
a trailing bit chain, or a presence-derived bit - the compiler lowers the bit into the
WHEN expression and delivers the pass-through WHEN result by storing the reserved
`__whenResult` rule variable at the head of the DO block; the gate opcodes and their
selection rule are untouched.

Because the convention is bytecode-capable by construction, user-defined shapers are a
future registration surface over the same convention (deferred; see Deferred).

## Arguments (modifiers + parameters)

A shaper **takes arguments just like a sensor does** - modifiers and parameters, declared
with the same core call-spec grammar (`bag`/`choice`/`optional`/`mod`/`param`, slot-indexed
via `mkCallDef`). In expression positions the arguments parse by the inline-call rules
(see `docs/specs/inline-action-arguments.md`): tight parameter values, innermost-first
binding, parentheses for a computed value. A shaper's full runtime inputs are: the
upstream signal or value, its own slot-indexed arg buffer, its per-call-site state, and
`ctx`. Built-ins may take no arguments (`invert`, `count`) or some; the mechanism
supports them uniformly.

## Built-in shapers

The calling convention is the substance; each built-in is small. The core set has four
families.

**Logic, edge, and memory** (bit to bit):

- **`invert`** - stateless logical NOT of the signal (fires while the input does not).
- **`once`** - a one-shot monostable: **fire once** when the input goes true - a
  single-tick pulse on the rising edge, then false until the next rising edge. Converts a
  level into a fire-once edge. Per-call-site state (the previous input level).
- **`latch`** - **hold**: go true on the input's rising edge and stay true until the page
  (re-)activates (see State lifecycle). Per-call-site state.
- **`toggle`** - **alternate** a held bit on each rising edge (on, off, on, ...): a T
  flip-flop. Per-call-site state (the bit).

**Timing** (bit to bit) - each takes a single duration parameter and samples the current
time; the trio is orthogonal (require-before / extend-after / suppress-after):

- **`sustained <duration>`** - true only after the input has been **continuously true for
  the duration** (a long-press / held-steady detector). Per-call-site state (the rising
  timestamp). This is the general form of per-sensor "held" semantics.
- **`linger <duration>`** - keep true for the duration **after the input goes true** (a
  retriggerable pulse stretcher): makes momentary events - an impact, a shake - actionable
  for a window. Per-call-site state (the last-true timestamp).
- **`cooldown <duration>`** - after passing a firing, **suppress for the duration** (a
  rate limit). Per-call-site state (the last-passed timestamp).

**Value** (value to value, or value to Boolean) - numeric input unless stated:

- **`mapped <inLow> <inHigh> <outLow> <outHigh>`** - linear remap: an input at `<inLow>`
  reads as `<outLow>`, an input at `<inHigh>` as `<outHigh>`, inputs between
  proportionally, and the output is clamped to the output range. An input range of zero
  width outputs `<outLow>`. Stateless.
- **`smoothed <duration>`** - exponential smoothing over elapsed think time with time
  constant `<duration>`: each sample moves the output toward the input by the share of
  the time constant the elapsed time represents, so a step input settles over a few
  durations and a long gap between samples lands the output near the input rather than
  replaying the gap. Per-call-site state (the smoothed value and the last sample time).
- **`changed`** - produces Boolean: true on a sample whose input differs from the
  previous sample's input, false otherwise, including the first sample after a reset.
  Input is any scalar type (number, Boolean, string, enum), compared exactly, which
  suits discrete values. With the optional **`by <amount>`** parameter (numeric input
  only) the comparison is a deadband against the value last reported true: a sample
  reads true when the input has moved at least `<amount>` from that reference, which
  then becomes the new reference - one firing per `<amount>` of accumulated movement,
  immune to the drift of a continuous signal. Per-call-site state (one scalar: the
  previous sample, or the reference).
- **`threshold <rise> <fall>`** (hysteresis; the name is undecided) - produces Boolean:
  goes true when the input reaches `<rise>` or above, false when it reaches `<fall>` or
  below, and holds its side between the two. The rise check wins a sample both bounds
  claim, so bounds that cross degrade to a plain at-or-above-`<rise>` comparison. The
  first sample after a reset takes its side from the rise check alone. Per-call-site
  state (the held bit).

**Bit to value** - read the upstream bit, produce a number; the output is never absent:

- **`ramp <duration>`** - 0 while the input is false; from a rising sample, the fraction
  of `<duration>` elapsed since it, clamped to 1: a 0-to-1 climb over wall time, computed
  from the think time. Per-call-site state (the rising timestamp).
- **`count`** - the number of rising edges sampled since the last reset, starting at 0.
  Per-call-site state (the count and the previous level).

A pass-through `level` is the identity (the raw signal) and needs no shaper.

## Compositions

The set is kept small by composition; these idioms are part of the design, not accidents:

- **Falling edge**: `invert` then `once` fires exactly once when the signal *ends*
  (`WHEN button A pressed invert once` - on release).
- **Until**: `latch` then `invert` is true *until the first occurrence*
  (`WHEN see food latch invert` - while food has never been seen this page).
- `toggle` or `latch` directly after `once` is unchanged (both are edge-triggered
  already); the chain is legal and the `once` is a no-op.
- **Every Nth** (uses the planned modulo operator):
  `WHEN pressed count % n = 0 and pressed count > 0 once` fires on every `n`th press.
  The guard conjunct excludes the reset state - `count` reads 0 before the first edge,
  and `0 % n = 0` - and the two `count` call sites sample the same signal on the same
  thinks, so they hold equal counts. This composition is the divider a dedicated
  `every <n>` shaper would be.
- **De-noised change**: `smoothed changed by <amount>` reports meaningful movement in a
  noisy reading: `smoothed` tames jitter and the deadband turns drift into one firing
  per `<amount>` of accumulated change. Over a continuous signal, `changed by` is the
  form to reach for - bare `changed` compares exactly and a continuous signal moves on
  nearly every sample, a smoothed one included.

## State lifecycle

**All per-call-site shaper state resets when the rule's page (re-)activates.** This is the
one lifecycle rule for the category. The reset has one meaning per read domain:

- **Bit-reading state resets to a false baseline**: `once` forgets its previous level,
  `toggle` clears its bit, `latch` releases its hold, the timing shapers forget their
  timestamps, and `count` returns to 0. A signal already true on the first sample after
  (re-)activation therefore reads as a rising edge: `once` fires, `latch` latches, and
  `count` counts it.
- **Value-reading state seeds from the first sample after the reset**: `smoothed` starts
  exactly at its first input, `changed` reports no change on it, and `threshold` takes
  its initial side from it.

A `latch` therefore holds until page re-entry; a duration/clear parameter is deferred
design (see Deferred). The same lifecycle rule binds user-defined shaper state (see
Defining shapers in ts-code).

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

## Enforcement

The category rules are compile-time validations, and the picker agrees with the compiler:

- The compiler rejects, with error-severity diagnostics: a bit-producing shaper anywhere
  but the trailing WHEN chain (the DO side, mid-expression, and the no-preceding-signal
  cases - the sole-WHEN-element and empty-WHEN-child cases); a value-producing shaper
  with no preceding operand or inside a trailing chain; a value-reading shaper whose
  operand type does not match its declared input type, on either side; a
  required-WHEN-result consumer whose result availability the shaper removes (`invert`).
- The picker offers a shaper tile only where the compiler accepts it - a bit-producing
  shaper after a complete WHEN signal, a value-producing shaper postfix of an operand of
  its input type - and the suggestion-compiler consistency oracle covers the category in
  both directions on both sides.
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

### Word and span

- **Each shaper is one word segment** in the sentence, carrying its tile's span. Its
  label and its `language.form` are one string: the sentence word (the form), and
  the candidate-chip label and typed handle (the label). A form may contain spaces
  ("just once" is one segment) but a shaper never owns two segments.
- A shaper's arguments are their own tiles and their own words, following the shaper's
  word in tile order. A duration-bearing form therefore **ends where the duration
  begins**: the form is the leading phrase and the duration literal is the next word
  ("held for" + "1s" reads "held for 1s"). A multi-parameter shaper interleaves modifier
  words from its call spec between its parameter words, as sensors do ("mapped from 0
  to 255 as 0 to 9"); wordings that would place an argument inside the form are not
  expressible and are not used.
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
  condition, or a DO-side argument phrase. "When distance smoothed is less than 20,
  glow." reads the WHEN example above; "..., set the brightness to light-level mapped
  from 0 to 255 as 0 to 9." reads the DO example. No new rendering machinery exists for
  them: they are ordinary words at their tile positions.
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
- Built-in forms ship in the tiles' registration metadata. Starting wordings, with final
  wording owned by the readability sweep under the idiom-over-polish posture:

  | shaper | form (sentence word) |
  | - | - |
  | `invert` | "not" (routed into the negated frame at chain head; suffix word otherwise) |
  | `once` | "just once" |
  | `toggle` | "on and off" |
  | `latch` | "and stay" |
  | `sustained` | "held for" (+ duration word) |
  | `linger` | "kept for" (+ duration word) |
  | `cooldown` | "at most every" (+ duration word) |
  | `mapped` | "mapped from" (+ range words, with "to" / "as" modifier words between) |
  | `smoothed` | "smoothed over" (+ duration word) |
  | `changed` | "changed" (+ optional "by" and amount words) |
  | `threshold` | "rising past" (+ bound word) "until below" (+ bound word) |
  | `ramp` | "ramping over" (+ duration word) |
  | `count` | "counted" |

- Form rules: no leading articles, and the distinguishing word starts a word of the form
  (so typing it reaches the candidate by prefix or word-prefix match).
- A shaper whose argument is not yet placed reads with its bare completion
  (`language.bare`, e.g. "held for a moment"), the same mechanism argument-taking
  sensors use.

### Input (composing a shaped rule)

- The candidate strip is oracle-driven, so shapers are offered exactly where the
  compiler accepts them: a bit-producing shaper after a complete signal on the WHEN
  side, and a value-producing shaper postfix of any complete operand of its input type,
  on either side -- at append, insert, and replace positions, including mid-chain.
  Shapers group under their own "Shapers" heading, ordered after Sensors.
- A shaper is typed by its form and committed like any word (Enter takes the top
  candidate; Space takes an exact or unique-prefix match); tapping the chip is the same
  commit. Chains compose by typing successive shaper words. Durations are typed as
  formatted numbers ("1s", "500ms"), minting the literal that reads back as typed.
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
The per-locale readability pass is the final arbiter of both readings.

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
  trailing placement, chainable with significant order, own modifiers and parameters --
  travel to the assistant through the same registration data that drives the picker.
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
  (including the empty-WHEN child case), a required-WHEN-result consumer under `invert`,
  an unresolvable shaper tile -- is a stable structured code, and a refused edit carries
  the code with the offending rule and tile identified. The assistant repairs against
  the code; it never has to rediscover a category rule by experiment.
- **Descriptions carry the un-derivable facts.** A shaper's name does not reveal its
  semantics, so each built-in's documentation leads with the facts no reader can
  derive: what it reads and produces, whether it acts on edges or levels, that its
  state is per call site, that all shaper state resets when the page (re-)activates,
  what each parameter measures, and that chain order matters. The composition idioms
  (falling edge is `invert` then `once`; until is `latch` then `invert`; every Nth and
  de-noised change per Compositions) are documented alongside the built-ins rather than
  left to be re-derived per session.
- **Traces show every chain position.** A shaper evaluation is an ordinary action
  dispatch, so the observable trace and the rehearsal summary record, for each
  evaluation, the signal it consumed and the signal it produced -- the trace as the
  dispatch's argument and result values, the rehearsal summary as its per-think dispatch
  entries. A rule held quiet by `cooldown`, or not yet satisfied by `sustained`, is
  therefore readable from the run: the upstream dispatch shows the input alive, and the
  shaper's own dispatch shows the chain holding it back. The assistant diagnoses a quiet
  rule from the recorded chain positions instead of concluding the sensor is broken. No
  shaper-specific trace line kind exists.
- **Scenario staging exercises the category honestly.** Edge-triggered shapers
  (`once`, `toggle`, `latch`, `count`) are verified only by staged transitions -- a
  level that changes mid-run -- not by a level held for the whole scenario; and any
  scenario asserting a timing shaper's behavior runs past the shaper's duration, never
  staged exactly on the boundary. A rehearsal window shorter than a `cooldown` or
  `sustained` duration makes a working rule look dead.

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
editor tile category + the built-in intrinsics on each platform's runtime. Independent of
the device-surface work; sensors ship with their natural signal and shapers layer on.
Inline action arguments (`docs/specs/inline-action-arguments.md`) is a prerequisite:
value shapers' modifiers and parameters parse by that grammar, so it lands first.

State size on the micro:bit runtime: every core shaper holds at most a scalar or two per
call site (`smoothed` a value and a timestamp, `count` a number and a level, `threshold`
a bit, `ramp` a timestamp, `mapped` nothing). `changed` holds one previous sample - in
its `by` form, one reference value - which is why its input is limited to scalar types:
the sample stays bounded and its comparison well-defined. The first non-scalar state the category would take on is `delayed`'s
sample buffer, and it is deferred (see Deferred).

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
  onSignal(ctx: Context, signal: boolean, args: { window?: number }): boolean {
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

- **`onSignal(ctx, signal, args)`.** The read domain picks the signal parameter's type -
  `boolean` for a bit-reading shaper, the declared input type for a value-reading one -
  and the produce domain picks the return type. A bit-to-bit body never sees the
  upstream *value*: WHEN-result pass-through is runtime machinery (see The WHEN result
  of a shaped rule), so a shaper body cannot violate the result-delivery rules. A
  value-reading body is never invoked on an absent input (see Absent values), so its
  value parameter is never nil.
- **Synchronous.** `onSignal` returns its output directly; a shaper is evaluated inside
  its expression and never parks (no `Promise`, no handles). An `async` or
  Promise-returning `onSignal` is rejected with a precise diagnostic.
- **State** uses the established user-code scoping: module-level `let` is per-call-site,
  which gives each chain position its own state with no new mechanism. The category's
  lifecycle rule binds this state too: per-call-site module state in a shaper body
  resets on page (re-)activation, with the per-domain reset meanings of State lifecycle.
  Whether that reset arrives through the general user-code lifecycle or a
  shaper-specific mechanism is the one open design point, settled when this surface is
  built.
- Declaration, extraction, ambient typing, and diagnostics follow the same conventions as
  the other user-code tile configs, including a precise diagnostic for any config the
  surface cannot support.
- `language?: TileLanguageConfig` (the `form`/`frame`/`bare` group the other configs
  carry) is part of the surface, wired explicitly into the extractor with the same
  per-member diagnostics -- a user-defined shaper names its own sentence word.

## Deferred

- **User-defined shapers** - the `Shaper({...})` surface above, covering all three
  domain pairs; the built-ins ship first and the convention is bytecode-capable by
  construction, so the surface is a registration feature when a real library consumer
  needs it. `debounce` (pass changes only after the signal has held steady for a window)
  is the canonical user-defined example and is deliberately not core.
- **`sometimes` / probability** - pass a firing with probability p. High play value, but
  it requires a deterministic seeded random service in the VM contract (both VMs must
  produce identical traces), so it waits on that service existing. A `noise` signal
  source requires the same service, so the two arrive together.
- **`eased`** - easing curves over a value (the tweening counterpart of `smoothed`); a
  small parameterized shaper when a consumer names the curves it needs.
- **`delayed <duration>`** - the input value as it was the duration ago. Needs a
  per-call-site sample buffer - the category's first non-scalar state, a real cost on
  the micro:bit - so it waits for a consumer that justifies it.
- **`latch` duration/clear parameter** - reset-after-a-duration or an explicit clear
  affordance, layered on the page-re-entry base semantics.
- **Iteration-instance state keying** - the language has no per-element iteration. If a
  per-element construct (`each`) lands, per-call-site shaper state must key by call site
  plus iteration instance, which likely touches the per-`callSiteId` state model in the
  VM contract; that keying is specified with the construct, not here.
- **Canonical migration** of per-sensor edge/level modifiers (the button `held`/`pressed`
  rework), per the coexist stance above.

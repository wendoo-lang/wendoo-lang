/**
 * Tile picker scenarios: short readable rules known to compile, by language
 * feature and from different directions, each tile of which the picker must
 * offer where it stands. They hold what the picker must offer; the suites that
 * hold its offers sound (`tile-suggestions-sound-by-parse.spec.ts`,
 * `tile-suggestions-no-silence.spec.ts`, `tile-suggestions-live-offers.spec.ts`,
 * `tile-suggestions-withheld-offers.spec.ts`) do not.
 *
 * The tileset is core's module, the usage corpus and the scenario module of
 * `__fixtures__/picker-scenarios.ts`, whose header lists every tile it adds
 * and the rule notation: `WHEN <side> DO <side>` a line, `OTHERWISE` or
 * `THEN` for those triggers, a child rule indented under its parent, sides in
 * the usage corpus's side notation.
 *
 * Each rule of the hand rules and the generated rules is judged the same way
 * (`pickerScenarios.judgeRules`): the whole brain builds with no diagnostic
 * but `DataTypeConverted`, and at the index of each tile of each side the
 * picker, asked as the editor asks (`buildInsertionContext` with the whole
 * side, the tile's index and the rule), offers that tile. Which list a tile
 * lands in, and any label, is not asserted. A failure names each rule with
 * its problems and each missing step as
 * `<WHEN|DO>: <tokens before it> >> <its token>`.
 *
 * - Hand rules, by feature: rules a person or an assistant writes. A rule that
 *   tests an edge says which in a comment beside it.
 * - Generated rules: every way of writing a value of a type (`kForms`) in
 *   every place that takes one (`kPlaces`), `_` standing for the value. A
 *   combination the compiler refuses is listed with its cause in
 *   `kRefusedCombinations`, exactly.
 * - Rules with one problem: the one parse or type diagnostic each gives, and
 *   where one tile makes the problem, that tile (marked `*`), which the
 *   picker does not offer where it stands. Each `why` names the rule that
 *   gives the problem: a rule of `docs/devs/call-spec-matching.md`, "Provider
 *   Order" of `.github/instructions/brain.instructions.md`, or the tile's own
 *   placement or type.
 * - Stated limits: rules the compiler accepts of which the picker withholds a
 *   step by a rule `.github/instructions/tile-suggestions.instructions.md`
 *   states, each step listed exactly; a limit that disappears fails, and its
 *   entry is then removed.
 *
 * To add a rule, write it under its feature, or add a form or a place; run
 * the spec, and where the compiler refuses a generated combination, list it
 * with its cause. The whole file runs in under five seconds.
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { RuleSide } from "@wendoo/core/brain";
import { ParseDiagCode, TypeDiagCode } from "@wendoo/core/brain/compiler";

import { type ScenarioEnvironment, pickerScenarios as scenarios } from "./__fixtures__/picker-scenarios";

// ---- Hand rules ----

/** Hand rules by language feature. */
const kHandRules: Record<string, readonly string[]> = {
  "a rule's sides": [
    "WHEN DO !reset",
    "WHEN @leaning DO !reset",
    "WHEN $boolean DO !reset",
    "WHEN @self DO !reset",
    "WHEN yes DO",
    "WHEN DO 1",
  ],
  "bare values": [
    "WHEN DO !nudge 1",
    "WHEN DO !nudge $number",
    "WHEN DO !nudge @random",
    "WHEN DO !nudge ( 1 )",
    "WHEN DO !nudge @self .Piece.size",
    "WHEN DO !nudge nil",
    "WHEN DO !aim #Spot",
    "WHEN DO !aim @stick",
    "WHEN DO !aim @locate 1",
    "WHEN DO !take-flag @near",
    'WHEN DO !take-text "s"',
    "WHEN DO !take-flag $boolean",
    "WHEN @within 1 DO !reset",
    "WHEN @within $Seat .Seat.rank DO !reset",
    "WHEN @nearest $Plan above left DO !reset",
    "WHEN @steer up $Seat left DO !reset",
  ],
  "values told apart by type": [
    "WHEN DO !send 1",
    'WHEN DO !send "s"',
    "WHEN DO !send yes",
    "WHEN DO !send #buffer",
    "WHEN DO !score 1 $Seat",
    "WHEN DO !score $Seat 1",
    "WHEN DO !place $Piece 1 above left",
    "WHEN DO !place left 1 $Glyph below",
    "WHEN DO !finish $Chime win $Flash",
    "WHEN DO !finish lose @self .Piece.owner",
    "WHEN DO !burst $Flash duration 1 $Piece",
    "WHEN DO !play $Melody looping",
    'WHEN DO !collect 1 "s" $Spot nil yes',
    "WHEN DO !score @self .Piece.owner 1 + 1",
    "WHEN DO !score 1 + 1 @self .Piece.owner",
  ],
  "argument words in any order": [
    "WHEN DO !beep rise",
    "WHEN DO !beep 1 duration 1 volume 1 pulse background",
    "WHEN DO !beep background volume 1 1",
    "WHEN DO !mark brisk quiet steady calm",
    "WHEN DO !sweep 1 to 1 duration 1 sine curve looping",
    "WHEN DO !hop strength",
    "WHEN DO !hop strength forward",
    "WHEN DO !hop strength 1 forward",
    "WHEN DO !hop forward strength 1",
    "WHEN DO !plot across 1 along 1 bright 1",
    'WHEN DO !configure amount 1 note "s" enabled yes phase #Phase origin $Spot target $Piece',
    "WHEN DO !configure fallback $Piece",
    "WHEN DO !configure fallback nil",
    "WHEN @tilt third DO !reset",
    "WHEN @leaning backward DO !reset",
  ],
  "repeats, sequences and conditions": [
    "WHEN DO !roll slowly slowly forward",
    "WHEN DO !roll backward quickly quickly quickly",
    "WHEN DO !show $Glyph $Glyph duration 1 $Glyph",
    "WHEN DO !travel place $Spot place @stick",
    'WHEN DO !recite text "s" pitch 1 loudly echo 1 label "s"',
    'WHEN DO !recite text "s" again again',
    "WHEN DO !dash near",
    "WHEN DO !dash 1 slowly far",
    "WHEN DO !dash speed 1 far",
    "WHEN DO !glide toward $Piece quickly up",
    "WHEN DO !glide away @self .Piece.at",
    "WHEN DO !glide $Offset toward $Offset speed 1",
    "WHEN DO !chant loudly loudly pitch 1 times 1",
    "WHEN DO !wait 1 ticks 1",
  ],
  "a sensor at the head of a WHEN side": [
    // Its result compared, computed with, read by a field and a chain of fields.
    "WHEN @tilt first > 1 DO !reset",
    "WHEN @heard == @near DO !reset",
    "WHEN ( @tilt third + 1 ) * 1 > 1 DO !reset",
    "WHEN @scan .Piece.size > 1 DO !glide toward ^found",
    'WHEN @nearest .Piece.owner .Seat.tag == "s" DO !reset',
    "WHEN @nearest $Plan above .Piece.size > 1 DO !reset",
    // Under a prefix operator and in a group, which leave it at the head.
    "WHEN not @leaning forward DO !reset",
    "WHEN not @leaning and $boolean DO !reset",
    "WHEN neg @tilt first > 1 DO !reset",
    "WHEN not ( @heard high ) DO !reset",
    "WHEN ( @leaning ) and yes DO !reset",
    // With arguments, and with `and` after it.
    "WHEN @within 1 and $boolean DO !reset",
    "WHEN @within 1 + 1 or yes DO !reset",
    "WHEN @tilt > 1 and @near DO !reset",
    // The head of a child rule's WHEN side.
    "WHEN @scan DO\n  WHEN @tilt < 1 DO !reset",
    // Head-only sensors, at the head.
    "WHEN @level * 1 > 1 DO !reset",
    "WHEN not @pressed DO !reset",
    "WHEN ( @pressed ) and yes DO !reset",
    "WHEN @scan DO\n  WHEN @level < 1 DO !reset",
  ],
  "core's sensors as values": [
    // `timer` and `this page starts` are inline: off the head of a WHEN side and on a DO side.
    "WHEN yes and &on-page-entered DO !reset",
    "WHEN $boolean or &sensor.timeout 1 DO !reset",
    "WHEN not ( $boolean and &sensor.timeout ) DO !reset",
    "WHEN DO !take-flag &on-page-entered",
    "WHEN DO !take-flag &sensor.timeout 1",
    "WHEN DO $boolean = &on-page-entered",
  ],
  "operators and precedence": [
    "WHEN $number < 1 DO !reset",
    "WHEN 1 + $number * 1 > 1 - 1 DO !reset",
    "WHEN $boolean and not @near DO !reset",
    "WHEN $number == 1 or $number == nil DO !reset",
    'WHEN $string == "s" DO !reset',
    "WHEN #Phase == $Phase DO !reset",
    "WHEN nil == $number DO !reset",
    "WHEN yes and nil == nil DO !reset",
    "WHEN ( 1 + 1 ) * 1 < neg 1 DO !reset",
    "WHEN not ( $number > 1 and $boolean ) DO !reset",
    "WHEN $boolean == yes DO !reset",
    "WHEN $number < 1 and $number > neg 1 DO !reset",
    "WHEN $boolean and $string DO !reset",
    "WHEN $Piece == @self DO !reset",
    "WHEN yes and #Phase == #Phase DO !reset",
    "WHEN yes and $Piece == $Piece DO !reset",
    // A prefix operator whose number a comparison carries on to the boolean `and` and `or` take.
    "WHEN $boolean and neg $number < 1 DO !reset",
    "WHEN $boolean or ( neg $number < 1 ) DO !reset",
    "WHEN $number > 1 and neg $number < 1 DO !reset",
    // A prefix operator over a sensor, at the WHEN side's root and as a comparison's right operand.
    "WHEN neg @distance $Spot > 1 DO !reset",
    "WHEN 1 < neg @distance $Spot DO !reset",
  ],
  "calculated arguments": [
    "WHEN DO !nudge 1 + $number",
    "WHEN DO !beep 1 * 1 duration $number / 1 volume ( 1 - 1 ) hold",
    "WHEN DO !take-flag not $boolean",
    "WHEN DO !aim ( $Spot )",
    "WHEN DO !take-number neg $number",
    'WHEN DO !take-text "s" + $string',
    "WHEN DO !glide toward $Offset + $Offset",
    "WHEN DO !glide $Spot - $Spot",
    "WHEN DO !take-number ( $Spot - $Spot ) .Offset.dx",
    "WHEN @within 1 + 1 DO !reset",
    "WHEN DO !take-number 1 + $Piece .Piece.size",
    "WHEN DO !score neg $Seat .Seat.rank $Seat",
  ],
  "fields and chains of fields": [
    "WHEN DO !take-number $Spot .Spot.x",
    "WHEN DO !take-text $Piece .Piece.owner .Seat.tag",
    "WHEN DO !take-text $Crew .Crew.lead .Piece.owner .Seat.tag",
    "WHEN DO !take-number $Crew .Crew.lead .Piece.at .Offset.dx + 1",
    "WHEN $Crew .Crew.lead == $Piece DO !reset",
    "WHEN $Piece .Piece.size > 1 DO !reset",
    'WHEN $Piece .Piece.owner .Seat.tag == "s" DO !reset',
    "WHEN 1 < $Crew .Crew.lead .Piece.size DO !reset",
    "WHEN not ( $Crew .Crew.lead .Piece.size > 1 ) DO !reset",
    "WHEN DO !title ( $Crew .Crew.lead .Piece.owner .Seat.tag )",
    "WHEN DO !finish $Crew .Crew.lead .Piece.owner",
    'WHEN $Crew .Crew.lead .Piece.owner .Seat.tag == "s" DO !reset',
    'WHEN DO !take-text $Crew .Crew.lead .Piece.owner .Seat.tag + "s"',
  ],
  "sensors inside arguments": [
    "WHEN DO !aim @stick raw",
    "WHEN DO !aim @stick raw smoothed",
    "WHEN DO !nudge @distance $Spot rounded",
    "WHEN DO !nudge @distance @stick raw",
    "WHEN DO !nudge @distance @locate 1 raw rounded",
    "WHEN DO !beep @random from 1 to 1 duration 1",
    "WHEN DO !beep @jitter 1 + 1 rounded volume 1",
    "WHEN DO !nudge @stick raw .Spot.x",
    "WHEN DO !nudge @stick .Spot.x + @stick .Spot.y",
    "WHEN DO !nudge @locate raw .Spot.x",
    "WHEN DO !nudge @locate 1 raw .Spot.x",
    "WHEN DO !nudge @locate 1 + 1 raw .Spot.x",
    "WHEN DO !nudge @locate ( 1 + 1 ) raw .Spot.x",
    "WHEN DO !nudge @locate @jitter 1 raw .Spot.x",
    "WHEN DO !nudge ( @locate 1 ) .Spot.x",
    "WHEN DO !nudge @pick 1 earliest .Piece.size",
    "WHEN DO !nudge @pick ( 1 ) earliest .Piece.size",
    "WHEN DO !nudge ( @pick $Seat ) .Piece.size",
    "WHEN DO !score @owner-of @self 1",
    "WHEN @near @self reach 1 DO !reset",
    "WHEN not @near @self DO !reset",
    "WHEN @distance $Spot < 1 DO !reset",
    "WHEN @near $Piece and @distance @stick rounded > 1 DO !reset",
    "WHEN @within @distance $Spot rounded DO !reset",
    "WHEN DO !take-flag @near reach @distance $Spot",
    "WHEN DO !take-text ( @owner-of $Piece ) .Seat.tag",
    "WHEN DO !nudge neg @distance $Spot",
    "WHEN DO !nudge neg @distance $Spot rounded + 1",
    // A sensor under a prefix operator, the comparison reading the prefix expression.
    "WHEN yes and neg @distance $Spot > 1 DO !reset",
    "WHEN yes and ( neg @distance $Spot > 1 ) DO !reset",
    "WHEN yes and neg @jitter 1 rounded > 1 DO !reset",
    "WHEN yes and neg @jitter > 1 DO !reset",
  ],
  "a value read for an argument another value filled": [
    "WHEN DO !place $Glyph $Piece .Piece.size",
    "WHEN DO !score $Seat $Seat .Seat.rank",
    "WHEN DO !stow $Piece $Piece .Piece.owner 1",
    "WHEN DO !stow $Piece $Piece .Piece.size",
    "WHEN DO !stow $Piece ( $Piece .Piece.size + 1 )",
    "WHEN DO !stow $Piece $Piece .Piece.size + 1",
    "WHEN DO !stow $Piece @pick 1 earliest .Piece.size",
    // A struct sensor a required word ends, standing as the second value of its type.
    "WHEN DO !stow $Piece @pick earliest .Piece.owner",
    "WHEN DO !stow $Piece @self .Piece.owner 1",
    "WHEN DO !nudge @tally $Glyph $Piece .Piece.size",
    "WHEN DO !score $Seat ( @owner-of $Piece ) .Seat.rank",
  ],
  assignments: [
    "WHEN DO $number = 1",
    "WHEN DO $number = $number + 1",
    'WHEN DO $string = "s" + 1',
    "WHEN DO $Spot = @stick raw",
    "WHEN DO $Piece .Piece.size = 1",
    "WHEN DO $Piece .Piece.at .Offset.dx = neg 1",
    "WHEN DO $Piece .Piece.owner .Seat.rank = 1",
    "WHEN DO @self .Piece.size = 1",
    "WHEN DO $Piece = nil",
    "WHEN DO $number = $Piece .Piece.owner .Seat.rank",
    "WHEN DO $number = $number = 1",
    "WHEN DO $number = $any = 1",
    "WHEN DO $any = $Piece",
    "WHEN DO $any = $Crew",
    "WHEN DO $any = 1",
    "WHEN DO $boolean = not $boolean",
    "WHEN DO $number = @distance @stick",
    "WHEN DO $number = ( $number = 1 ) + 1",
    "WHEN DO $string = $Crew .Crew.lead .Piece.owner .Seat.tag",
    "WHEN DO $Offset = $Offset + ( $Spot - $Spot )",
    // The variable of the `any` type in a group, under a prefix operator, and as a sum's operand.
    "WHEN DO $number = ( $any = 1 )",
    "WHEN DO $number = neg ( $any = 1 )",
    "WHEN DO $number = $number + ( $any = 1 )",
  ],
  conversions: [
    "WHEN DO !send $Spot",
    "WHEN DO !banner 1 center",
    'WHEN DO !place "s" $Piece',
    'WHEN DO !take-number "s"',
    "WHEN DO !take-flag 1",
    "WHEN 1 DO !reset",
    "WHEN DO !send @stick raw",
    "WHEN DO !take-text #Phase",
  ],
  groups: [
    "WHEN DO !nudge ( ( 1 + 1 ) )",
    "WHEN ( yes ) DO !reset",
    "WHEN ( $number + 1 ) > 1 DO !reset",
    "WHEN DO !nudge ( @self ) .Piece.size",
    "WHEN DO !score ( 1 ) ( $Seat )",
    "WHEN ( not yes ) and ( $number == 1 ) DO !reset",
    "WHEN ( neg @distance $Spot ) > 1 DO !reset",
  ],
  "outputs, child rules, otherwise and then": [
    "WHEN @scan DO !glide toward ^found",
    "WHEN @scan DO !nudge ^found .Piece.size",
    "WHEN @scan DO ^gap .Offset.dx = 1",
    "WHEN @scan DO\n  WHEN DO !glide toward ^gap",
    "WHEN @scan DO\n  WHEN ^found .Piece.size > 1 DO !glide away ^found",
    "WHEN @leaning DO !reset\nOTHERWISE DO !halt",
    "WHEN @leaning DO !reset\nTHEN DO !halt",
    "WHEN @scan DO\n  WHEN yes DO\n    WHEN DO !place ^found 1",
  ],
  "shapers in the trailing chain": [
    // After a sensor, a comparison, `not`, a closed group, a sensor with words, `timer 1`.
    "WHEN @leaning &once DO !reset",
    "WHEN $number > 1 &once DO !reset",
    "WHEN not @near &once DO !reset",
    "WHEN ( yes and $boolean ) &once DO !reset",
    "WHEN @tilt first &once DO !reset",
    "WHEN @leaning backward &once DO !reset",
    "WHEN &sensor.timeout 1 &once DO !reset",
    "WHEN @near @self reach 1 &once DO !reset",
    // A head-only sensor at the head, and a signal whose output DO reads.
    "WHEN @pressed &once DO !reset",
    "WHEN @nearest $Plan above &once DO !reset",
    "WHEN @scan &once DO !glide toward ^found",
    // Chains: runs of different shapers.
    "WHEN yes &once ~steady reach 1 ~every 1 DO !reset",
    "WHEN @leaning &once ~every 1 DO !reset",
    "WHEN @leaning ~every 1 rounded &once DO !reset",
    // A shaper's arguments: a bare value, a word, a parameter, values told apart by type.
    "WHEN yes ~every rounded 1 DO !reset",
    "WHEN yes ~every 1 + $number DO !reset",
    "WHEN yes ~every ( 1 + 1 ) rounded DO !reset",
    "WHEN yes ~every @jitter 1 rounded DO !reset",
    "WHEN yes ~steady reach 1 DO !reset",
    "WHEN yes ~steady reach $Piece .Piece.size DO !reset",
    "WHEN yes ~sift $Seat 1 DO !reset",
    "WHEN yes ~sift 1 $Seat DO !reset",
    "WHEN yes ~sift @self .Piece.owner DO !reset",
    "WHEN @scan ~every ^found .Piece.size DO !reset",
    // Under `otherwise` and `then`, and in a child rule.
    "WHEN @leaning DO !reset\nOTHERWISE @near &once DO !halt",
    "WHEN @leaning DO !reset\nTHEN yes &once DO !halt",
    "WHEN @scan DO\n  WHEN @leaning &once DO !reset",
    "WHEN @scan DO\n  WHEN $number > 1 ~steady reach 1 &once DO !glide toward ^found",
    // Core's `invert`, `latch`, `toggle` and `nth`: each alone, `nth` with and without its bare value,
    // `invert once` (the falling edge), `latch invert` (until), and a run of all four with `once`.
    "WHEN @leaning &invert DO !reset",
    "WHEN @near &latch DO !reset",
    "WHEN @pressed &toggle DO !reset",
    "WHEN @pressed &nth DO !reset",
    "WHEN @pressed &nth 1 DO !reset",
    "WHEN @pressed &nth $number + 1 DO !reset",
    "WHEN @pressed &invert &once DO !reset",
    "WHEN @near &latch &invert DO !reset",
    "WHEN $number > 1 &once &nth 1 &toggle &latch &invert DO !reset",
    "WHEN @scan &latch DO !glide toward ^found",
    "WHEN @leaning DO !reset\nOTHERWISE @near &toggle DO !halt",
    "WHEN @scan DO\n  WHEN @leaning &nth 1 &latch DO !reset",
    // Core's `sustained`, `linger` and `cooldown`: each alone, with and without its seconds, the
    // seconds an expression, the orders the shapers' docs name, a value chain before one, the WHEN
    // result after one, under `otherwise` and in a child rule.
    "WHEN @pressed &sustained DO !reset",
    "WHEN @pressed &sustained 1 DO !reset",
    "WHEN @near &linger DO !reset",
    "WHEN @near &linger $number DO !reset",
    "WHEN @pressed &cooldown DO !reset",
    "WHEN @pressed &cooldown $number + 1 DO !reset",
    "WHEN @pressed &sustained 1 &once DO !reset",
    "WHEN @pressed &once &cooldown 1 DO !reset",
    "WHEN @pressed &sustained 1 &linger 1 + 1 DO !reset",
    "WHEN @pressed &nth 1 + 1 &linger 1 DO !reset",
    "WHEN @jitter ~smoothed > 1 &sustained 1 DO !reset",
    "WHEN @scan &sustained DO !glide toward ^found",
    "WHEN @leaning DO !reset\nOTHERWISE @near &linger DO !halt",
    "WHEN @scan DO\n  WHEN @leaning &cooldown 1 DO !reset",
  ],
  "value shapers": [
    // After a sensor, with and without its arguments; a bit reader; a struct read and given.
    "WHEN @jitter ~smoothed > 1 DO !reset",
    "WHEN @jitter 1 rounded ~smoothed 1 > 1 DO !reset",
    "WHEN @distance $Spot ~smoothed < 1 DO !reset",
    "WHEN @distance $Spot ~beyond reach 1 DO !reset",
    "WHEN @near &count > 1 DO !reset",
    "WHEN $Piece ~seat-of .Seat.rank > 1 DO !reset",
    // Stacked, and before `once`: runs of different shapers.
    "WHEN @jitter ~smoothed ~capped 1 ~beyond DO !reset",
    "WHEN @distance $Spot ~beyond &once DO !reset",
    "WHEN @jitter ~smoothed > 1 &once DO !reset",
    // One shaper on two operands, each its own run.
    "WHEN @jitter ~smoothed < $number ~smoothed DO !reset",
    "WHEN ( @jitter ~smoothed + 1 ) ~smoothed > 1 DO !reset",
    // `eased` can repeat: after itself twice, and again with another shaper between.
    "WHEN @jitter ~eased ~eased 1 ~eased > 1 DO !reset",
    "WHEN @jitter ~eased ~smoothed ~eased ~beyond DO !reset",
    // In a comparison, under `not`, in a group.
    "WHEN 1 < @jitter ~smoothed DO !reset",
    "WHEN $number ~capped 1 == 1 DO !reset",
    "WHEN not $number ~beyond DO !reset",
    "WHEN ( $number + 1 ) ~smoothed > 1 DO !reset",
    "WHEN yes and ( @jitter ~smoothed > 1 ) DO !reset",
    // In an actuator's slot, with a conversion to make, in a parameter's value, in an assignment.
    "WHEN DO !nudge @jitter ~smoothed",
    "WHEN DO !nudge $number ~capped 1 + 1",
    "WHEN DO !take-text 1 ~shout",
    "WHEN DO !take-flag $number ~beyond reach 1",
    "WHEN DO !finish win $Piece ~seat-of $Flash",
    "WHEN DO !beep duration $number ~smoothed rise",
    "WHEN DO !hop strength 1 ~capped 1 forward",
    "WHEN DO $number = @jitter ~smoothed",
    "WHEN DO $Seat = @self ~seat-of",
    // A struct a word ends only after a value, in a group an accessor reads.
    "WHEN DO !nudge ( 1 ~piece-at 1 earliest ) .Piece.size",
    // A value its holder's tier turned away, made a type the holder takes.
    "WHEN DO !stow $Piece $Piece ~seat-of",
    // In a child rule, on both sides.
    "WHEN @scan DO\n  WHEN ^found .Piece.size ~smoothed > 1 DO !nudge ^found ~seat-of .Seat.rank",
    // Core's `count` and `threshold`: each alone, `threshold`'s words in either order and each alone, under a
    // comparison, before `once`, the two together, and on a DO side.
    "WHEN @pressed &count DO !reset",
    "WHEN @pressed &count > 1 &once DO !reset",
    "WHEN @jitter &threshold DO !reset",
    "WHEN @jitter &threshold &above 1 DO !reset",
    "WHEN @jitter &threshold &below 1 DO !reset",
    "WHEN @jitter &threshold &above 1 &below 1 DO !reset",
    "WHEN @jitter &threshold &below 1 &above 1 DO !reset",
    "WHEN @distance $Spot &threshold &above $number + 1 &below 1 &once DO !reset",
    "WHEN @jitter &threshold == yes DO !reset",
    "WHEN @jitter &threshold &count > 1 DO !reset",
    "WHEN DO !nudge @near &count",
    "WHEN DO !take-flag @jitter &threshold &above 1 &below 1",
    "WHEN DO $number = @near &count + 1",
    // Core's `mapped`: the spec's five rules, its output words before `from` and before each other, before
    // `threshold` and `once`, and in an assigned sum.
    "WHEN @jitter &mapped &from 1 &input-to 1 &as 1 &output-to 1 < 1 DO !reset",
    "WHEN DO !nudge @jitter &mapped &from 1 &input-to 1 &as 1 &output-to 1",
    "WHEN @jitter &mapped &from 1 &input-to 1 < 1 DO !reset",
    "WHEN @jitter &mapped &input-to 1 > 1 DO !reset",
    "WHEN @jitter &mapped &input-to 1 &from 1 > 1 DO !reset",
    "WHEN @jitter &mapped &input-to 1 &as 1 &from 1 &output-to 1 > 1 DO !reset",
    "WHEN @jitter &mapped &input-to 1 &output-to 1 &as 1 > 1 DO !reset",
    "WHEN @distance $Spot &mapped &input-to $number + 1 &threshold &once DO !reset",
    "WHEN DO $number = @jitter &mapped &input-to 1 + 1",
    // Core's `changed`: the spec's two rules, over a string and an enum value, `by` with a sum, before `linger`
    // and `once`, after another value shaper, and on a DO side.
    "WHEN @pressed &changed DO !reset",
    "WHEN @jitter &changed &by 1 DO !reset",
    "WHEN $string &changed DO !reset",
    "WHEN $Phase &changed DO !reset",
    "WHEN @jitter &changed &by $number + 1 DO !reset",
    "WHEN @jitter &changed &by 1 &linger 1 DO !reset",
    "WHEN @pressed &changed &once DO !reset",
    "WHEN @jitter &mapped &input-to 1 &changed &by 1 DO !reset",
    "WHEN $number ~smoothed &changed DO !reset",
    "WHEN DO !take-flag $string &changed",
    // Core's `smoothed` and `ramp`: the spec's four rules; each with its number left out and with a sum; `smoothed`
    // before `changed by` and before `threshold`, `ramp` before `mapped`; each on both sides.
    "WHEN @distance $Spot &smoothed 1 < 1 DO !reset",
    "WHEN DO !nudge @jitter &smoothed 1",
    "WHEN @pressed &ramp 1 > 1 DO !reset",
    "WHEN DO !nudge @near &ramp 1 &mapped &from 1 &input-to 1 &as 1 &output-to 1",
    "WHEN @jitter &smoothed > 1 DO !reset",
    "WHEN @jitter &smoothed $number + 1 < 1 DO !reset",
    "WHEN DO !nudge @jitter &smoothed",
    "WHEN DO $number = @jitter &smoothed 1 + 1",
    "WHEN @jitter &smoothed 1 &changed &by 1 DO !reset",
    "WHEN DO !take-flag @jitter &smoothed &changed &by 1",
    "WHEN @jitter &smoothed 1 &threshold &above 1 DO !reset",
    "WHEN DO !take-flag @jitter &smoothed &threshold",
    "WHEN @pressed &ramp DO !reset",
    "WHEN @pressed &ramp $number + 1 > 1 DO !reset",
    "WHEN DO !nudge @near &ramp",
    "WHEN DO $number = @near &ramp 1 + 1",
    "WHEN @pressed &ramp &mapped &input-to 1 > 1 DO !reset",
    "WHEN DO !nudge @near &ramp &mapped &input-to 1",
  ],
};

// ---- Generated rules ----

/** Every way of writing a value of a type the tests place: a literal, a variable, a sensor, an accessor chain, an operator, a group. */
const kForms: Record<string, readonly string[]> = {
  number: [
    "1",
    "$number",
    "@random",
    "@random from 1 to 1",
    "@jitter",
    "@jitter 1 rounded",
    "@distance $Spot",
    "@distance @stick raw rounded",
    "( 1 )",
    "( $number + 1 )",
    "1 + 1",
    "1 + 1 * $number",
    "neg 1",
    "neg $Piece .Piece.size",
    "$Piece .Piece.size",
    "@self .Piece.owner .Seat.rank",
    "$Crew .Crew.lead .Piece.owner .Seat.rank",
    "$Spot .Spot.x + $Spot .Spot.y",
    "@stick raw .Spot.x",
    "@locate 1 raw .Spot.x",
    "@pick earliest .Piece.size",
    "@pick 1 earliest .Piece.size",
    "( @pick $Seat ) .Piece.size",
    "( @locate 1 ) .Spot.x",
    "@tally 1 $Piece",
    "1 + @stick .Spot.x",
    "@jitter @stick .Spot.x",
    "( $Spot - $Spot ) .Offset.dx",
    "$number ~smoothed",
  ],
  string: [
    '"s"',
    "$string",
    '"s" + $string',
    "$Piece .Piece.owner .Seat.tag",
    "$Crew .Crew.lead .Piece.owner .Seat.tag",
    '( "s" )',
    '$Seat .Seat.tag + "s"',
  ],
  boolean: [
    "yes",
    "$boolean",
    "not yes",
    "not $boolean",
    "@near",
    "@near $Piece",
    "@near reach 1",
    "not @near @self reach 1",
    "( yes )",
    "( not yes )",
    "$number ~beyond",
  ],
  Piece: [
    "#Piece",
    "$Piece",
    "@self",
    "$Crew .Crew.lead",
    "( $Piece )",
    "@pick earliest",
    "@pick $Seat",
    "@pick 1 earliest",
    "( @pick $Seat )",
  ],
  Seat: [
    "$Seat",
    "@self .Piece.owner",
    "@owner-of $Piece",
    "@owner-of @self",
    "$Crew .Crew.lead .Piece.owner",
    "( $Seat )",
    "$Piece ~seat-of",
  ],
  Spot: ["$Spot", "#Spot", "@stick", "@stick raw smoothed", "@locate", "@locate 1 raw", "( @stick raw )"],
  Offset: [
    "$Offset",
    "@self .Piece.at",
    "$Offset + $Offset",
    "$Spot - $Spot",
    "@stick raw - @locate",
    "$Piece .Piece.at + $Offset",
  ],
};

/** Every place that takes a value of a type: its name, the type, and the rule with `_` where the value stands. */
const kPlaces: readonly (readonly [place: string, type: string, rule: string])[] = [
  ["a whole bare value", "number", "WHEN DO !nudge _"],
  ["a required bare value", "number", "WHEN DO !take-number _"],
  ["a bare value then a word", "number", "WHEN DO !beep _ rise"],
  ["a parameter's value", "number", "WHEN DO !beep duration _"],
  ["a parameter's value after a value", "number", "WHEN DO !beep 1 volume _ hold"],
  ["the value of a parameter declaring optionalValue", "number", "WHEN DO !hop strength _ forward"],
  ["a choice told apart by type", "number", "WHEN DO !send _"],
  ["the first of two told apart by type", "number", "WHEN DO !score _ $Seat"],
  ["the second of two told apart by type", "number", "WHEN DO !score $Seat _"],
  ["a sensor's bare value", "number", "WHEN DO !nudge @jitter _"],
  ["a sensor's bare value before its word", "number", "WHEN DO !nudge @jitter _ rounded"],
  ["a sensor's parameter", "number", "WHEN DO !nudge @random from _"],
  ["inside a sensor a field reads", "number", "WHEN DO !nudge @locate _ raw .Spot.x"],
  ["a sensor's value at the head", "number", "WHEN @within _ DO !reset"],
  ["a shaper's bare value", "number", "WHEN yes ~every _ DO !reset"],
  ["core's `nth`'s bare value", "number", "WHEN yes &nth _ DO !reset"],
  ["core's `sustained`'s seconds", "number", "WHEN yes &sustained _ DO !reset"],
  ["core's `linger`'s seconds", "number", "WHEN yes &linger _ DO !reset"],
  ["core's `cooldown`'s seconds", "number", "WHEN yes &cooldown _ DO !reset"],
  ["a shaper's bare value before its word", "number", "WHEN yes ~every _ rounded DO !reset"],
  ["a shaper's parameter", "number", "WHEN yes ~steady reach _ &once DO !reset"],
  ["the second of two told apart by type in a shaper", "number", "WHEN yes ~sift $Seat _ DO !reset"],
  ["a signal before a shaper", "number", "WHEN _ &once DO !reset"],
  ["a value shaper's bare value", "number", "WHEN DO !nudge $number ~eased _"],
  ["a value shaper's required value", "number", "WHEN DO !nudge $number ~capped _"],
  ["a value shaper's parameter", "number", "WHEN $number ~beyond reach _ DO !reset"],
  ["a value shaper's value before its word", "number", "WHEN DO !nudge ( 1 ~piece-at _ earliest ) .Piece.size"],
  ["core's `mapped`'s `from`", "number", "WHEN DO !nudge $number &mapped &from _ &input-to 1"],
  ["core's `mapped`'s input `to`", "number", "WHEN $number &mapped &input-to _ > 1 DO !reset"],
  ["core's `mapped`'s output `to`", "number", "WHEN DO !nudge $number &mapped &input-to 1 &output-to _"],
  ["the operand of core's `mapped`", "number", "WHEN _ &mapped &input-to 1 &as 1 > 1 DO !reset"],
  ["core's `changed`'s `by`", "number", "WHEN $number &changed &by _ DO !reset"],
  ["a text operand of core's `changed`", "string", "WHEN _ &changed DO !reset"],
  ["a Boolean operand of core's `changed`", "boolean", "WHEN _ &changed DO !reset"],
  ["the operand of a value shaper", "number", "WHEN _ ~eased > 1 DO !reset"],
  ["the right of a comparison with a sensor at the head", "number", "WHEN @tilt first > _ DO !reset"],
  ["a sum with the result of a sensor at the head", "number", "WHEN @tilt + _ > 1 DO !reset"],
  ["the right of a comparison with a head-only sensor", "number", "WHEN @level > _ DO !reset"],
  ["compared with a head-only sensor's field", "number", "WHEN @nearest .Piece.size < _ DO !reset"],
  ["the left of a comparison", "number", "WHEN _ < 1 DO !reset"],
  ["the right of a comparison", "number", "WHEN 1 < _ DO !reset"],
  ["a sum's right operand", "number", "WHEN DO !nudge 1 + _"],
  ["a product's left operand", "number", "WHEN DO !nudge _ * 1"],
  ["a group", "number", "WHEN DO !nudge ( _ )"],
  ["an assigned value", "number", "WHEN DO $number = _"],
  ["a field's assigned value", "number", "WHEN DO $Piece .Piece.size = _"],
  ["a chained assignment", "number", "WHEN DO $any = $number = _"],
  ["an untyped value", "number", "WHEN DO !collect _"],
  ["a second value of a holder", "number", "WHEN DO !stow $Piece _"],
  ["compared with nil", "number", "WHEN nil == _ DO !reset"],
  ["a comparison after and", "number", "WHEN yes and _ > 1 DO !reset"],
  ["a comparison in a group after or", "number", "WHEN yes or ( _ < 1 ) DO !reset"],
  ["a comparison in a group under not", "number", "WHEN not ( _ > 1 ) DO !reset"],
  ["the right of a comparison after and", "number", "WHEN yes and 1 > _ DO !reset"],
  ["two comparisons", "number", "WHEN _ > 1 and _ < 1 DO !reset"],
  ["a product of groups", "number", "WHEN DO !nudge ( _ ) * ( _ )"],
  ["a negated group", "number", "WHEN DO !nudge neg ( _ )"],
  ["a sum and a parameter's value", "number", "WHEN DO !beep _ + _ rise duration _"],
  ["a comparison compared with a boolean", "number", "WHEN ( _ > 1 ) == yes DO !reset"],
  ["a group in an assigned value", "number", "WHEN DO $number = 1 + ( _ ) * 1"],
  ["a child rule's sides", "number", "WHEN @scan DO\n  WHEN _ > 1 DO !nudge _"],
  ["an otherwise rule", "number", "WHEN yes DO !reset\nOTHERWISE DO !nudge _"],
  ["compared after and", "string", 'WHEN yes and _ == "s" DO !reset'],
  ["compared in a group after or", "string", "WHEN yes or ( _ != $string ) DO !reset"],
  ["compared first", "string", "WHEN _ == $string DO !reset"],
  [
    "compared with a head-only sensor's chain of fields",
    "string",
    "WHEN @nearest .Piece.owner .Seat.tag == _ DO !reset",
  ],
  ["a required bare value", "string", "WHEN DO !take-text _"],
  ["a bare value then a word", "string", "WHEN DO !banner _ center"],
  ["a parameter's value", "string", "WHEN DO !configure note _ enabled yes"],
  ["a choice told apart by type", "string", "WHEN DO !send _"],
  ["the right of equal-to", "string", "WHEN $string == _ DO !reset"],
  ["an assigned value", "string", "WHEN DO $string = _"],
  ["a sum's right operand", "string", 'WHEN DO !take-text "s" + _'],
  ["a group compared with a boolean after and", "boolean", "WHEN yes and ( _ ) == yes DO !reset"],
  ["two groups joined by and", "boolean", "WHEN ( _ ) and yes and ( _ ) DO !reset"],
  ["a group joined by or", "boolean", "WHEN ( _ or yes ) and yes DO !reset"],
  ["a negated group in a parameter's value", "boolean", "WHEN DO !configure enabled not ( _ )"],
  ["a required bare value", "boolean", "WHEN DO !take-flag _"],
  ["a condition", "boolean", "WHEN _ DO !reset"],
  ["a signal before a chain", "boolean", "WHEN _ &once ~every 1 DO !reset"],
  ["the right of and", "boolean", "WHEN yes and _ DO !reset"],
  ["the right of and after a sensor at the head", "boolean", "WHEN @leaning and _ DO !reset"],
  ["the right of and after a head-only sensor", "boolean", "WHEN @pressed and _ DO !reset"],
  ["the left of or", "boolean", "WHEN _ or yes DO !reset"],
  ["a negated group", "boolean", "WHEN not ( _ ) DO !reset"],
  ["a parameter's value before a word", "boolean", "WHEN DO !configure enabled _ amount 1"],
  ["an assigned value", "boolean", "WHEN DO $boolean = _"],
  ["a choice told apart by type", "boolean", "WHEN DO !send _"],
  ["compared after and", "Piece", "WHEN yes and _ == $Piece DO !reset"],
  ["compared in a group under not", "Piece", "WHEN not ( _ == $Piece ) DO !reset"],
  ["a group a field reads after and", "Piece", "WHEN yes and ( _ ) .Piece.size > 1 DO !reset"],
  ["a group a field reads", "Piece", "WHEN DO !nudge ( _ ) .Piece.size"],
  ["a group two fields read", "Piece", "WHEN DO !take-text ( _ ) .Piece.owner .Seat.tag"],
  ["the first of two told apart by type", "Piece", "WHEN DO !place _ 1"],
  ["a conditional value", "Piece", "WHEN DO !glide toward _ up"],
  ["a parameter's value", "Piece", "WHEN DO !configure target _"],
  ["a sensor's value", "Piece", "WHEN @near _ reach 1 DO !reset"],
  ["a head-only sensor's value", "Piece", "WHEN @nearest _ above DO !reset"],
  ["compared with a head-only sensor's result", "Piece", "WHEN @nearest == _ DO !reset"],
  ["a signal before a shaper", "Piece", "WHEN _ &once DO !reset"],
  ["the operand of a value shaper a field reads", "Piece", "WHEN DO !take-text _ ~seat-of .Seat.tag"],
  ["an assigned value", "Piece", "WHEN DO $Piece = _"],
  ["the right of equal-to", "Piece", "WHEN $Piece == _ DO !reset"],
  ["a nested sensor's value", "Piece", "WHEN DO !score @owner-of _"],
  ["an untyped parameter's value", "Piece", "WHEN DO !configure fallback _"],
  ["the first of two told apart by type", "Seat", "WHEN DO !score _ 1"],
  ["a value after a word", "Seat", "WHEN DO !finish win _ $Flash"],
  ["a sensor's value at the head", "Seat", "WHEN @steer up _ DO !reset"],
  ["the first of two told apart by type in a shaper", "Seat", "WHEN yes ~sift _ 1 DO !reset"],
  ["a field's assigned value", "Seat", "WHEN DO $Piece .Piece.owner = _"],
  ["a nested sensor's choice", "Seat", "WHEN DO !glide toward @pick _"],
  ["the second of a holder, a number after it", "Seat", "WHEN DO !stow $Piece _ 1"],
  ["a required bare value", "Spot", "WHEN DO !aim _"],
  ["one parameter word twice", "Spot", "WHEN DO !travel place _ place _"],
  ["a nested sensor's value before its word", "Spot", "WHEN DO !nudge @distance _ rounded"],
  ["a nested sensor's value compared", "Spot", "WHEN @distance _ < 1 DO !reset"],
  ["an assigned value", "Spot", "WHEN DO $Spot = _"],
  ["a value converted for a choice", "Spot", "WHEN DO !send _"],
  ["a group a field reads after a difference", "Spot", "WHEN DO !nudge ( _ - $Spot ) .Offset.dx"],
  ["the right of a difference", "Spot", "WHEN DO !glide $Spot - _"],
  ["a bare value", "Offset", "WHEN DO !glide _"],
  ["a conditional value before a word", "Offset", "WHEN DO !glide away _ quickly"],
  ["a field's assigned value", "Offset", "WHEN DO $Piece .Piece.at = _"],
  ["a group a field reads in a sum", "Offset", "WHEN DO !nudge ( _ ) .Offset.dx + 1"],
  ["the right of a sum", "Offset", "WHEN DO !glide $Offset + _"],
  ["a second Piece a field reads", "Piece", "WHEN DO !stow $Piece _ .Piece.size"],
  ["a second Piece a field reads, a number after it", "Piece", "WHEN DO !stow $Piece _ .Piece.owner 1"],
  ["a second Seat a field reads", "Seat", "WHEN DO !score $Seat _ .Seat.rank"],
  ["a second Piece a field reads after a number", "Piece", "WHEN DO !stow $Piece 1 _ .Piece.owner"],
  ["a second Piece a field reads in a nested holder", "Piece", "WHEN DO !nudge @tally $Piece _ .Piece.size"],
];

/** A sensor whose anonymous number argument stands outside a choice takes the value placed after it, whatever its type. */
const kTakenByNestedSensor =
  "the nested sensor takes the value after it as its own bare value: outside a choice an anonymous argument takes a value of any type";
/** After a sensor's last argument value an arithmetic operator extends that value (W2), here a struct no overload takes. */
const kBindsInsideArgument =
  "an arithmetic operator after a sensor's last argument value binds inside that value, a struct no overload of the operator takes";
/** `+` and `-` share a precedence and associate left. */
const kAssociatesLeft =
  "`+` and `-` associate left: `+` takes the Offset and the Spot as its operands, and no overload of `+` takes that pair";
/** An accessor right after a sensor's bare value reads that value, not the sensor's result. */
const kAccessorReadsValue =
  "the accessor reads the sensor's bare value, not its result, which stays a second value of the holder's filled type";

/** A value shaper after a sensor's or a shaper's argument value ends that value and reads the call (V2). */
const kShaperReadsCall =
  "V2: a value shaper ends a sensor's or a shaper's argument value and reads that call, not the value before it: the value stays the call's argument, the shaper reads the call's result, and a word of the call after the shaper has no call to go to";
/** A value shaper's anonymous number outside a choice takes the value placed after it, whatever its type. */
const kTakenByShaper =
  "the value shaper takes the value after it as its own bare value: outside a choice an anonymous argument takes a value of any type";
/** A value shaper that ends a chain shaper's argument value stands after the chain (V2, V4). */
const kShaperAfterChain =
  "V2 and V4: a value shaper ends the chain shaper's argument value, so it stands after the trailing chain and starts the side's surplus";

/**
 * The generated combinations the compiler refuses, each with its problems by
 * code name and its cause; the list is exact.
 */
const kRefusedCombinations: readonly { rule: string; problems: readonly string[]; cause: string }[] = [
  { rule: "WHEN DO !score @jitter $Seat", problems: ["DataTypeMismatch"], cause: kTakenByNestedSensor },
  { rule: "WHEN DO !nudge @distance $Spot * 1", problems: ["NoOverloadForBinaryOp"], cause: kBindsInsideArgument },
  { rule: "WHEN DO !nudge @tally 1 $Piece * 1", problems: ["NoOverloadForBinaryOp"], cause: kBindsInsideArgument },
  {
    rule: "WHEN DO !beep @distance $Spot + @distance $Spot rise duration @distance $Spot",
    problems: ["NoOverloadForBinaryOp"],
    cause: kBindsInsideArgument,
  },
  {
    rule: "WHEN DO !beep @tally 1 $Piece + @tally 1 $Piece rise duration @tally 1 $Piece",
    problems: ["NoOverloadForBinaryOp"],
    cause: kBindsInsideArgument,
  },
  { rule: "WHEN DO !glide $Offset + $Spot - $Spot", problems: ["NoOverloadForBinaryOp"], cause: kAssociatesLeft },
  {
    rule: "WHEN DO !glide $Offset + @stick raw - @locate",
    problems: ["NoOverloadForBinaryOp"],
    cause: kAssociatesLeft,
  },
  {
    rule: "WHEN DO !stow $Piece @pick $Seat .Piece.size",
    problems: ["UnexpectedExpressionAfterExpression", "UncompilableExpressionDropped"],
    cause: kAccessorReadsValue,
  },
  {
    rule: "WHEN DO !stow $Piece @pick $Seat .Piece.owner 1",
    problems: ["UnexpectedExpressionAfterExpression", "UncompilableExpressionDropped"],
    cause: kAccessorReadsValue,
  },
  {
    rule: "WHEN DO !score $Seat @owner-of $Piece .Seat.rank",
    problems: ["UnexpectedExpressionAfterExpression", "UncompilableExpressionDropped"],
    cause: kAccessorReadsValue,
  },
  {
    rule: "WHEN DO !score $Seat @owner-of @self .Seat.rank",
    problems: ["UnexpectedExpressionAfterExpression", "UncompilableExpressionDropped"],
    cause: kAccessorReadsValue,
  },
  {
    rule: "WHEN DO !stow $Piece 1 @pick $Seat .Piece.owner",
    problems: ["UnexpectedExpressionAfterExpression", "UncompilableExpressionDropped"],
    cause: kAccessorReadsValue,
  },
  {
    rule: "WHEN DO !nudge @tally $Piece @pick $Seat .Piece.size",
    problems: ["UnexpectedExpressionAfterExpression", "UncompilableExpressionDropped"],
    cause: kAccessorReadsValue,
  },
  { rule: "WHEN DO !score $number ~smoothed $Seat", problems: ["DataTypeMismatch"], cause: kTakenByShaper },
  {
    rule: "WHEN DO !nudge @jitter $number ~smoothed rounded",
    problems: ["UnexpectedTokenKindInExpression", "UncompilableExpressionDropped"],
    cause: kShaperReadsCall,
  },
  {
    rule: "WHEN DO !nudge @locate $number ~smoothed raw .Spot.x",
    problems: ["UnexpectedTokenKindInExpression", "DataTypeMismatch", "UncompilableExpressionDropped"],
    cause: kShaperReadsCall,
  },
  {
    rule: "WHEN DO !nudge ( 1 ~piece-at $number ~smoothed earliest ) .Piece.size",
    problems: ["ActionCallParseFailure", "UnexpectedExpressionAfterExpression", "UncompilableExpressionDropped"],
    cause: kShaperReadsCall,
  },
  {
    rule: "WHEN DO !nudge $number &mapped &from $number ~smoothed &input-to 1",
    problems: ["ActionCallParseFailure", "UnexpectedTokenKindInExpression", "UncompilableExpressionDropped"],
    cause: kShaperReadsCall,
  },
  {
    rule: "WHEN @steer up $Piece ~seat-of DO !reset",
    problems: ["DataTypeMismatch", "DataTypeMismatch"],
    cause: kShaperReadsCall,
  },
  {
    rule: "WHEN DO !glide toward @pick $Piece ~seat-of",
    problems: ["DataTypeMismatch", "DataTypeMismatch"],
    cause: kShaperReadsCall,
  },
  {
    rule: "WHEN yes ~every $number ~smoothed DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes &nth $number ~smoothed DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes &sustained $number ~smoothed DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes &linger $number ~smoothed DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes &cooldown $number ~smoothed DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes ~every $number ~smoothed rounded DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes ~steady reach $number ~smoothed &once DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes ~sift $Seat $number ~smoothed DO !reset",
    problems: ["ValueShaperAfterChain", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
  {
    rule: "WHEN yes ~sift $Piece ~seat-of 1 DO !reset",
    problems: ["ValueShaperAfterChain", "DataTypeMismatch", "UncompilableExpressionDropped"],
    cause: kShaperAfterChain,
  },
];

/** Every generated rule: each form of a place's type standing for each `_` of the place's rule. */
function generatedRules(): { place: string; rule: string }[] {
  const rules: { place: string; rule: string }[] = [];
  for (const [place, type, rule] of kPlaces) {
    for (const form of kForms[type]) rules.push({ place: `${type}: ${place}`, rule: rule.replaceAll("_", form) });
  }
  return rules;
}

// ---- Rules with one problem ----

/**
 * A rule with one problem: `rule`, where `*` marks the tile that makes the
 * problem, if one does (`**` marks the multiply tile); `code`, the one parse
 * or type diagnostic it gives, a compilation diagnostic that follows it not
 * compared; `why`, the rule that gives it (of `docs/devs/call-spec-matching.md`,
 * "Provider Order", or the tile's placement or type). Where the same problem
 * stands at several tiles, `count` says how many, one diagnostic each, and
 * the first of those tiles is marked.
 */
type ProblemRule = {
  readonly rule: string;
  readonly code: ParseDiagCode | TypeDiagCode;
  readonly why: string;
  readonly count?: number;
};

const kProblemRules: readonly ProblemRule[] = [
  {
    rule: "WHEN $Spot *&changed DO !reset",
    code: TypeDiagCode.DataTypeMismatch,
    why: "core's `changed` reads a value of the kinds number, Boolean, string and enum as it is, or one a registered conversion turns into a number, Boolean or string, and a `Spot` converts to a buffer alone",
  },
  {
    rule: "WHEN DO !aim *1",
    code: TypeDiagCode.DataTypeMismatch,
    why: "Typed Bare Values: outside a choice a bare value fills the anonymous argument, and type checking finds no conversion from a number to a Spot",
  },
  {
    rule: "WHEN DO !send $Piece",
    code: TypeDiagCode.DataTypeMismatch,
    why: "Typed Bare Values: no option of the choice takes a Piece as it is or by a conversion, so it falls to the third tier and fills the number",
  },
  {
    rule: "WHEN DO !score @jitter $Seat",
    code: TypeDiagCode.DataTypeMismatch,
    why: "N3, innermost first: the nested sensor's bare number takes the Seat by declaration order, outside a choice",
  },
  {
    rule: "WHEN DO !nudge 1 *1",
    code: ParseDiagCode.UnexpectedExpressionAfterExpression,
    why: "B7 and N8: the call's one value is filled, and a tile that begins an expression starts the side's surplus",
  },
  {
    rule: "WHEN DO !score $Seat 1 *1",
    code: ParseDiagCode.UnexpectedExpressionAfterExpression,
    why: "Typed Bare Values: the second number's tier is the filled number argument, so it is turned away into the surplus",
  },
  {
    rule: "WHEN DO !nudge *rise",
    code: ParseDiagCode.UnexpectedTokenKindInExpression,
    why: "B7 and N8: a word the call does not name is turned away and reported as a word",
  },
  {
    rule: "WHEN DO !mark brisk *brisk",
    code: ParseDiagCode.UnexpectedTokenKindInExpression,
    why: "B2: an argument outside a repeat is filled once, so the second word is turned away",
  },
  {
    rule: "WHEN DO !roll slowly slowly slowly *slowly",
    code: ParseDiagCode.UnexpectedTokenKindInExpression,
    why: "B4: a tile beyond the repeat's max is not consumed",
  },
  {
    rule: "WHEN DO !aim",
    code: ParseDiagCode.ActionCallParseFailure,
    why: "What an Incomplete Call Consumes: the required Spot is missing, so the call is incomplete",
  },
  {
    rule: "WHEN DO !chant times 1",
    code: ParseDiagCode.ActionCallParseFailure,
    why: "B4: the repeated word with a min of 1 has no repetition when the call ends",
  },
  {
    rule: "WHEN DO !beep ( 1 *rise",
    code: ParseDiagCode.ExpectedClosingParen,
    why: "N7: a word no call in the group takes ends the unclosed group, which reports the missing parenthesis, and the word goes to the call outside",
  },
  {
    rule: "WHEN DO !beep 1 + *rise",
    code: ParseDiagCode.ExpectedExpressionInSubExpr,
    why: "N8: in an argument value a word the call names ends the value, the operand missing (`move 1 + fast`)",
  },
  {
    rule: "WHEN DO !beep duration *rise",
    code: ParseDiagCode.ExpectedExpressionInSubExpr,
    why: "Lone Parameter Words: a word without optionalValue followed by a tile that begins no operand is lone and reports its missing value; the call takes the next word",
  },
  {
    rule: "WHEN DO !nudge 1 *)",
    code: ParseDiagCode.UnexpectedControlFlowInExpression,
    why: "N8: a closing parenthesis no group opened is the side's surplus",
  },
  {
    rule: "WHEN DO !nudge *+ 1",
    code: ParseDiagCode.UnexpectedOperatorInExpression,
    why: "W2: an infix operator right after an actuator's tile does not parse and starts the side's surplus",
  },
  {
    rule: "WHEN @leaning *@heard DO !reset",
    code: ParseDiagCode.UnexpectedExpressionAfterExpression,
    why: "N8: a sensor after a complete expression begins an expression, which starts the side's surplus; nothing inside the surplus reports",
  },
  {
    rule: "WHEN DO *@pressed",
    code: ParseDiagCode.TilePlacementSideMismatch,
    why: "W4: a head-only sensor on the DO side",
  },
  {
    rule: "WHEN yes and *@pressed DO !reset",
    code: ParseDiagCode.HeadOnlySensorOutOfPosition,
    why: "W4: a head-only sensor right of `and` is off the head of its WHEN side",
  },
  {
    rule: "WHEN 1 < *@level DO !reset",
    code: ParseDiagCode.HeadOnlySensorOutOfPosition,
    why: "W4: a head-only sensor right of a comparison is off the head",
  },
  {
    rule: "WHEN @within *@level DO !reset",
    code: ParseDiagCode.HeadOnlySensorOutOfPosition,
    why: "W4: a head-only sensor as another call's bare value is off the head",
  },
  {
    rule: "WHEN @near reach *@level DO !reset",
    code: ParseDiagCode.HeadOnlySensorOutOfPosition,
    why: "W4: a head-only sensor directly after a parameter word is the word's value, off the head",
  },
  {
    rule: "WHEN yes and ( *@pressed ) DO !reset",
    code: ParseDiagCode.HeadOnlySensorOutOfPosition,
    why: "W4: a group that is not at the head leaves the head-only sensor in it off the head",
  },
  {
    rule: "WHEN yes and not *@pressed DO !reset",
    code: ParseDiagCode.HeadOnlySensorOutOfPosition,
    why: "W4: a prefix operator that is not at the head leaves its operand off the head",
  },
  {
    rule: "WHEN $boolean == *@pressed and @pressed DO !reset",
    code: ParseDiagCode.HeadOnlySensorOutOfPosition,
    count: 2,
    why: "W4: each head-only sensor off the head is reported at its own tile",
  },
  {
    rule: "WHEN *!reset DO",
    code: ParseDiagCode.TilePlacementSideMismatch,
    why: "W4: an actuator at the head of a WHEN side",
  },
  {
    rule: "WHEN DO !nudge *!reset",
    code: ParseDiagCode.UnexpectedActionCallAfterExpression,
    why: "W4: an actuator as an argument value of a call",
  },
  {
    rule: "WHEN DO !take-flag 1 *< 1",
    code: ParseDiagCode.TilePlacementSideMismatch,
    why: "core registers the comparison operator tiles for the WHEN side only (`TilePlacement.WhenSide`)",
  },
  {
    rule: "WHEN DO !nudge $number *= 1",
    code: ParseDiagCode.AssignmentInArgumentValue,
    why: "Assignments in Argument Values: the operator's own tile reports it, and the assignment parses on",
  },
  {
    rule: "WHEN DO !nudge $Piece *+ 1",
    code: TypeDiagCode.NoOverloadForBinaryOp,
    why: "Typed Bare Values: an operator judges its operands by its overloads, and none takes a Piece with a number; no slot judges the failed value",
  },
  {
    rule: "WHEN DO !nudge neg $Piece",
    code: TypeDiagCode.NoOverloadForUnaryOp,
    why: "Typed Bare Values: negation has no overload over a Piece, and no conversion reaches a number from it",
  },
  {
    rule: "WHEN DO !nudge @distance $Spot ** 1",
    code: TypeDiagCode.NoOverloadForBinaryOp,
    why: "W2: after a sensor's last argument value an arithmetic operator extends that value, a Spot no overload multiplies",
  },
  {
    rule: "WHEN DO !nudge $Spot *.Piece.size",
    code: TypeDiagCode.AccessorBaseTypeMismatch,
    why: "an accessor reads only a value of its own struct type, and `.Piece.size` stands after a Spot",
  },
  {
    rule: "WHEN *&once DO !reset",
    code: ParseDiagCode.ShaperWithoutSignal,
    why: "The Trailing Chain, C4: at the start of a side nothing stands before a shaper to read",
  },
  {
    rule: "WHEN yes and *&once DO !reset",
    code: ParseDiagCode.ShaperWithoutSignal,
    why: "The Trailing Chain, C4: where an operand would stand, after an infix operator, a shaper is a stray tile",
  },
  {
    rule: "WHEN ( yes *&once ) DO !reset",
    code: ParseDiagCode.ShaperOutsideChain,
    why: "The Trailing Chain, C4: after a group's expression a shaper starts the group's surplus",
  },
  {
    rule: "WHEN DO !reset *&once",
    code: ParseDiagCode.TilePlacementSideMismatch,
    why: "The Trailing Chain, C5: the chain is taken on a DO side, and the placement check reports a bit-producing shaper",
  },
  {
    rule: "WHEN @distance *&once DO !reset",
    code: ParseDiagCode.ActionCallParseFailure,
    why: "The Trailing Chain, C2: a call before a shaper ends at it, so `distance` misses its required Spot",
  },
  {
    rule: "WHEN yes ~steady reach *&once DO !reset",
    code: ParseDiagCode.ExpectedExpressionInSubExpr,
    why: "Lone Parameter Words: a word without optionalValue followed by a tile that begins no operand reports its missing value",
  },
  {
    rule: "WHEN DO !glide toward *^found",
    code: ParseDiagCode.OutputTileMissingProvider,
    why: "Provider Order: no rule around it, nothing on its rule's WHEN side, and no tile before it provides the output",
  },
  {
    rule: "WHEN DO !reset\n  WHEN DO !glide toward *^found",
    code: ParseDiagCode.OutputTileMissingProvider,
    why: "Provider Order, clause 1: the parent rule holds no provider of the output either",
  },
  {
    rule: "WHEN *~smoothed DO !reset",
    code: ParseDiagCode.ShaperWithoutSignal,
    why: "Value Shapers, V5: at the start of a side nothing stands before a value shaper to read",
  },
  {
    rule: "WHEN yes &once *~smoothed DO !reset",
    code: ParseDiagCode.ValueShaperAfterChain,
    why: "Value Shapers, V4: a value shaper after the trailing chain starts the side's surplus",
  },
  {
    rule: "WHEN DO !reset *~smoothed",
    code: ParseDiagCode.ShaperWithoutSignal,
    why: "Value Shapers, V5: right after an actuator's call no value stands before the shaper, which starts the side's surplus",
  },
  {
    rule: "WHEN $Piece *~smoothed > 1 DO !reset",
    code: TypeDiagCode.DataTypeMismatch,
    why: "Value Shapers, V6: a value reader takes its operand as an argument slot takes a value, and nothing makes a Piece a number; the comparison over the failed type reports nothing",
  },
];

/** The rule `marked` without its mark, and where the marked tile stands: the line of its rule, its side and index. */
function markedTile(marked: string): { rule: string; line?: number; side?: RuleSide; index?: number } {
  const lines = marked.split("\n");
  let found: { line: number; side: RuleSide; index: number } | undefined;
  const clean = lines.map((text, line) => {
    const tokens = text.trim().split(/\s+/);
    const doAt = tokens.indexOf("DO");
    const markAt = tokens.findIndex((token) => token.startsWith("*") && token.length > 1);
    if (markAt < 0) return text;
    const side = doAt >= 0 && markAt > doAt ? RuleSide.Do : RuleSide.When;
    found = { line, side, index: side === RuleSide.Do ? markAt - doAt - 1 : markAt - 1 };
    const indent = text.slice(0, text.length - text.trimStart().length);
    tokens[markAt] = tokens[markAt].slice(1);
    return indent + tokens.join(" ");
  });
  return { rule: clean.join("\n"), ...found };
}

// ---- Stated limits ----

/**
 * Rules the compiler accepts of which the picker withholds the steps
 * `missing`, each by the rule of `tile-suggestions.instructions.md` `why` names.
 */
const kStatedLimits: readonly { rule: string; missing: readonly string[]; why: string }[] = [
  {
    rule: "WHEN $string and $boolean DO !reset",
    missing: ["WHEN: $string >> and"],
    why: "invariant 5: an infix operator is offered by an overload taking the left operand's type exactly, and `and` takes a string only by its conversion to a boolean",
  },
  {
    rule: "WHEN not nil == $number DO !reset",
    missing: ["WHEN: not >> nil"],
    why: "invariant 16: the nil literal is not offered as the operand of a prefix operator",
  },
  {
    rule: "WHEN DO $string = neg $number",
    missing: ["DO: $string = >> neg"],
    why: "invariant 3: a prefix operator is offered by an overload whose result type a target holds exactly or an infix operator carries on to one; a string target takes a number only by a conversion, and no operator takes a number exactly to a string",
  },
  {
    rule: "WHEN DO !glide toward $number ~piece-at 1 earliest up",
    missing: ["DO: !glide toward >> $number"],
    why: "invariant 27: no value is offered because a shaper after it would make it fit, and nothing else makes a number a Piece",
  },
  {
    rule: "WHEN DO !glide toward $Crew .Crew.count ~piece-at 1 earliest up",
    missing: ["DO: !glide toward $Crew >> .Crew.count"],
    why: "invariant 27: no accessor is offered because a shaper after it would make its field fit; `.Crew.lead` is the accessor that reads the Crew to a Piece",
  },
  {
    rule: "WHEN DO !glide toward $Crew &count ~piece-at 1 earliest up",
    missing: ["DO: !glide toward $Crew >> &count"],
    why: "invariant 27: no shaper is offered because a further shaper after it would make its output fit",
  },
  {
    rule: "WHEN DO !nudge 1 ~piece-at 1 earliest .Piece.size",
    missing: ["DO: !nudge 1 >> ~piece-at", "DO: !nudge 1 ~piece-at >> 1"],
    why: "invariant 27, the limit of invariant 22: a struct-valued shaper whose ending word a value must precede is offered for an accessor to read only as the whole content of a group, and where it stands bare by editing no word placed next ends it",
  },
  {
    rule: "WHEN yes &once &once DO !reset",
    missing: ["WHEN: yes &once >> &once"],
    why: "invariant 26: a shaper that cannot repeat is not offered in the run of shapers it would join where that run holds it already",
  },
  {
    rule: "WHEN @jitter ~smoothed ~smoothed 1 ~beyond DO !reset",
    missing: ["WHEN: @jitter ~smoothed >> ~smoothed"],
    why: "invariant 26: a shaper that cannot repeat is not offered in the run of shapers it would join where that run holds it already",
  },
  {
    rule: "WHEN $number &mapped &input-to 1 &mapped &input-to 1 &as 1 > 1 DO !reset",
    missing: ["WHEN: $number &mapped &input-to 1 >> &mapped"],
    why: "invariant 26: a shaper that cannot repeat is not offered in the run of shapers it would join where that run holds it already",
  },
  {
    rule: "WHEN ( @jitter ~smoothed ) ~smoothed > 1 DO !reset",
    missing: ["WHEN: ( @jitter ~smoothed ) >> ~smoothed"],
    why: "invariant 26: parentheses directly around a shaper do not end its run, so the shaper after them joins it",
  },
];

// ---- Tests ----

/** Each rule of `rules` the judgement fails, one line each: the rule, its problems and its missing steps. */
function failures(env: ScenarioEnvironment, rules: readonly string[]): string[] {
  const failed: string[] = [];
  for (const rule of rules) {
    const { problems, missing } = scenarios.judgeRules(env, rule);
    if (problems.length === 0 && missing.length === 0) continue;
    failed.push(`${rule.replaceAll("\n", " / ")} | problems: ${problems.join(", ")} | missing: ${missing.join(" ; ")}`);
  }
  return failed;
}

describe("tile picker scenarios", () => {
  let env: ScenarioEnvironment;

  before(() => {
    env = scenarios.createEnvironment();
  });

  describe("hand rules: each builds and each of its tiles is offered where it stands", () => {
    for (const [feature, rules] of Object.entries(kHandRules)) {
      test(feature, () => {
        const failed = failures(env, rules);
        assert.deepEqual(failed, [], `rules that fail:\n${failed.join("\n")}`);
      });
    }
  });

  describe("generated rules: each form of a type in each place that takes one", () => {
    const refused = new Set(kRefusedCombinations.map((entry) => entry.rule));

    test("each combination the compiler accepts is offered tile by tile", () => {
      const rules = generatedRules()
        .map((entry) => entry.rule)
        .filter((rule) => !refused.has(rule));
      const failed = failures(env, rules);
      assert.deepEqual(failed, [], `rules that fail:\n${failed.join("\n")}`);
    });

    test("the combinations the compiler refuses are the listed ones, with their problems", () => {
      const found = generatedRules()
        .map((entry) => ({ rule: entry.rule, problems: scenarios.buildProblems(env, entry.rule) }))
        .filter((entry) => entry.problems.length > 0);
      assert.deepEqual(
        found.map((entry) => `${entry.rule} | ${entry.problems.join(", ")}`).sort(),
        kRefusedCombinations.map((entry) => `${entry.rule} | ${entry.problems.join(", ")}`).sort()
      );
    });

    test("each place names a type that has forms, and no two places of a type share a rule", () => {
      for (const [place, type] of kPlaces) assert.ok(kForms[type] !== undefined, `${place}: forms of ${type}`);
      const rules = kPlaces.map(([, type, rule]) => `${type} ${rule}`);
      assert.equal(new Set(rules).size, rules.length);
    });
  });

  describe("rules with one problem: the diagnostic it gives, and the tile that makes it withheld", () => {
    for (const { rule: marked, code, why, count } of kProblemRules) {
      test(`${marked.replaceAll("\n", " / ")}: ${scenarios.codeName(code)}`, () => {
        const { rule, line, side, index } = markedTile(marked);
        const parseOrType = scenarios
          .buildProblems(env, rule)
          .filter((name) => name in ParseDiagCode || name in TypeDiagCode);
        assert.deepEqual(parseOrType, Array(count ?? 1).fill(scenarios.codeName(code)), why);
        if (line === undefined || side === undefined || index === undefined) return;
        const built = scenarios.buildBrain(env, rule).sides[2 * line + (side === RuleSide.Do ? 1 : 0)];
        const tile = built.tiles[index];
        assert.ok(!scenarios.offersAt(env, built, index).includes(tile.tileId), `${built.tokens[index]} is withheld`);
      });
    }

    test("after an accessor over a value of another struct, which only replacing that value reaches, nothing is offered", () => {
      // Invariant 23: the value stands before the accessor, so no placed tile mends it.
      for (const rule of ["WHEN DO !nudge $Spot .Piece.size", "WHEN DO !nudge $Piece .Chime.tone"]) {
        const side = scenarios.buildBrain(env, rule).sides[1];
        assert.deepEqual(scenarios.offersAt(env, side, side.tiles.length), [], rule);
      }
    });
  });

  describe("stated limits: the steps the picker withholds of rules the compiler accepts", () => {
    for (const { rule, missing, why } of kStatedLimits) {
      test(rule, () => {
        const judged = scenarios.judgeRules(env, rule);
        assert.deepEqual(judged.problems, [], `${rule} builds`);
        assert.deepEqual(judged.missing, missing, why);
      });
    }
  });
});

# Shapers

A shaper is a tile that takes the condition or the value before it and returns a changed one.
Most shapers keep state: they remember their input from earlier frames, so what they return
can depend on more than the current frame.

Shapers are how a rule:

- fires once when a condition becomes true, instead of on every frame while it stays true
  (`tile:tile.shaper->once`);
- waits until a condition has stayed true for a while (`tile:tile.shaper->sustained`);
- turns a number into true or false (`tile:tile.shaper->threshold`);
- smooths a number that fluctuates (`tile:tile.shaper->smoothed`).

Each shaper has its own page with its full details. This page covers what all shapers have in
common: where each one goes, how several are read together, what the DO side receives, what
state they keep, and when they evaluate their input. `concept:combining-shapers` shows how to
combine them to get a behavior, such as doing something once when a button is released.

## Where a Shaper Goes

There are two places a shaper can go, and each shaper goes in only one of them.

### At the End of the WHEN Side

These shapers go after everything else on the **WHEN** side, and apply to the whole condition
before them. Their input is that condition, treated as true or false, and they return true or
false. The rule fires on the frames where the last of them returns true. They belong on the
WHEN side only: on the **DO** side, the editor reports one as a problem.

| Tile                             | Returns                                                                                                   | Parameter                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `tile:tile.shaper->once`         | True on the frame where the condition turns from false to true.                                           | None.                                                                                                  |
| `tile:tile.shaper->invert`       | True on every frame where the condition is false.                                                         | None.                                                                                                  |
| `tile:tile.shaper->latch`        | True from the first frame where the condition is true, on every frame after that, until it resets.       | None.                                                                                                  |
| `tile:tile.shaper->toggle`       | Switches between false and true each time the condition turns from false to true.                        | None.                                                                                                  |
| `tile:tile.shaper->nth`          | True each time the condition has turned from false to true a set number of times.                        | How many times. Optional, defaults to 2.                                                               |
| `tile:tile.shaper->sustained`    | True once the condition has stayed true for a set time without a break, until the condition becomes false. | How long the condition must stay true, in seconds. Optional, defaults to 1 second.                    |
| `tile:tile.shaper->linger`       | True while the condition is true, and for a set time after it becomes false.                             | How long the output stays true after the condition becomes false, in seconds. Optional, defaults to 1 second. |
| `tile:tile.shaper->cooldown`     | True when the condition is true, at most once in a set time.                                              | The wait after each true output, in seconds. Optional, defaults to 1 second.                           |

A value that is not a true/false value counts the way any WHEN side counts it: the number 0
counts as false, empty text counts as false, and so does **nothing**, which means there is no
value at all. `concept:nothing` has the details.

### Directly After a Value

These shapers go directly after a value, such as a variable or a sensor, on either side of a
rule. They apply to that one value and return a new value in its place, which the rest of the
rule uses as it would use any value: compare it, do math with it, store it, or use it as a
parameter of a DO tile.

| Tile                          | Input                                                                 | Returns                                                                                   | Parameters                                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.shaper->threshold` | A number.                                                             | True once the number reaches an upper threshold, false once it falls to a lower threshold. | `tile:tile.parameter->above`: the upper threshold, in the unit of the input. Optional, defaults to 0.5. `tile:tile.parameter->below`: the lower threshold, in the unit of the input. Optional, defaults to the upper threshold minus a tenth of its distance from 0.                                                             |
| `tile:tile.shaper->count`     | A true/false value.                                                   | The number of times the input has turned from false to true.                              | None.                                                                                                                                                                                                                                                                                                                             |
| `tile:tile.shaper->mapped`    | A number.                                                             | The number converted from an input range to an output range.                              | `tile:tile.parameter->from`: the start of the input range. Optional, defaults to 0. `tile:tile.parameter->input-to`: the end of the input range. Required. `tile:tile.parameter->as`: the start of the output range. Optional, defaults to 0. `tile:tile.parameter->output-to`: the end of the output range. Optional, defaults to 1. |
| `tile:tile.shaper->changed`   | A number, a true/false value, text, or an enum value.                 | True on a frame where the input is different from the frame before.                       | `tile:tile.parameter->by`: the smallest change of a number that counts, in the unit of the input. Optional, with no default: without it, any change counts.                                                                                                                                                                   |
| `tile:tile.shaper->smoothed`  | A number.                                                             | A number that moves toward the input at a steady rate, instead of jumping when it jumps.  | How long the output takes to reach a new input, in seconds. Optional, defaults to 0.5 seconds.                                                                                                                                                                                                                                    |
| `tile:tile.shaper->ramp`      | A true/false value.                                                   | A number that rises from 0 to 1 while the input stays true.                               | How long the rise takes, in seconds. Optional, defaults to 1 second.                                                                                                                                                                                                                                                              |

A shaper whose input is a number converts a value of another type where it can: true becomes 1,
false becomes 0, and text such as `"42"` becomes the number it spells. Otherwise the editor
reports a problem. A shaper whose input is a true/false value treats any other value as true or
false: the number 0 counts as false, empty text counts as false, and so does **nothing**, which
means there is no value at all. `concept:nothing` has the details.

When one of these shapers ends the WHEN side, the rule fires on the frames where its output is
true, for a true/false output, or not 0, for a number. One exception: when the value before
`tile:tile.shaper->mapped` or `tile:tile.shaper->smoothed` is a single sensor that returns a
value only when it finds something, the rule fires whenever the sensor finds something, even when
the output is 0.

## Several Shapers in a Row

At the end of the WHEN side, the first shaper's input is the condition, and each shaper after it
takes the output of the one before it, from left to right. The rule fires on the frames where the
last one returns true. So the order of the tiles changes the result. `pressed`
`tile:tile.shaper->sustained` 2 `tile:tile.shaper->once` fires on a single frame each time
`pressed` has stayed true for 2 seconds. `pressed` `tile:tile.shaper->once`
`tile:tile.shaper->sustained` 2 never fires, because `tile:tile.shaper->once` is true on single
frames only.

Shapers placed after a value stack the same way: each one applies to the output of the one before
it.

Both kinds can be used in one rule. The shapers placed after a value are part of the condition,
and the shapers at the end of the WHEN side come after it and apply to the whole of it. A shaper
placed after a value cannot come after the shapers at the end of the WHEN side: the editor
reports it as a problem, and the rule runs without it and without the tiles after it.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->smoothed",
        "tile.literal->number:<number>->1[time_seconds]",
        "tile.shaper->threshold",
        "tile.parameter->above",
        "tile.literal->number:<number>->60",
        "tile.parameter->below",
        "tile.literal->number:<number>->40",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xAlarms000000001",
        "tile.op->assign",
        "tile.var->xAlarms000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Each time noise, smoothed over 1 second, reaches 60, add 1 to alarms."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAlarms000000001",
      "varName": "alarms",
      "varType": "number:<number>",
      "uniqueId": "xAlarms000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1[time_seconds]",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "time_seconds"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->60",
      "valueType": "number:<number>",
      "value": 60,
      "valueLabel": "60",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->40",
      "valueType": "number:<number>",
      "value": 40,
      "valueLabel": "40",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    }
  ]
}
```

Here `tile:tile.shaper->smoothed` applies to `noise`, `tile:tile.shaper->threshold` applies to the
smoothed number, and `tile:tile.shaper->once` applies to the whole condition, which is the output
of `tile:tile.shaper->threshold`. The rule fires on each frame where
`tile:tile.shaper->threshold` turns from false to true.

## What a Shaper Placed After a Value Applies To

A shaper placed after a value applies to the one value directly before it, not to everything
before it:

- In `speed` greater than `limit` `tile:tile.shaper->smoothed`, the shaper applies to `limit`
  alone, and the comparison reads `speed` against the smoothed `limit`.
- To make it apply to a longer expression, put `tile:tile.cf->open-paren` and
  `tile:tile.cf->close-paren` around the expression first. `tile:tile.cf->open-paren` `noise`
  greater than 50 `tile:tile.cf->close-paren` `tile:tile.shaper->count` counts the times the
  comparison turns from false to true. Without the parentheses, `tile:tile.shaper->count` would
  apply to 50 alone.
- Placed after the parameters of a sensor, or of another shaper, it applies to that tile's
  result. In `distance` `tile:tile.shaper->mapped` `tile:tile.parameter->input-to` `limit`
  `tile:tile.shaper->smoothed`, the second shaper applies to the result of
  `tile:tile.shaper->mapped`, not to `limit`. To apply it to the parameter's value alone, put
  that value and the shaper in parentheses: `tile:tile.parameter->input-to`
  `tile:tile.cf->open-paren` `limit` `tile:tile.shaper->smoothed` `tile:tile.cf->close-paren`.

A shaper's own number parameter can be arithmetic. In `pressed` `tile:tile.shaper->ramp` 2
multiplied by 9, the multiplication is part of the duration, so the rise takes 18 seconds. To
multiply the result of `tile:tile.shaper->ramp` instead, put the multiplication in front: 9
multiplied by `pressed` `tile:tile.shaper->ramp` 2. A comparison ends the parameter:
`noise` `tile:tile.shaper->smoothed` 1 greater than 50 compares the smoothed number with 50.

## What the DO Side Receives

When the WHEN side ends with a shaper placed after a value, the **DO** side receives that shaper's
output, as it receives the value of any WHEN side.

With shapers at the end of the WHEN side, the DO side receives the value of the condition before
them on a frame where that condition is true, and nothing on a frame where it is false. The
shapers decide on which frames the rule fires, not what the DO side receives. A rule can fire on
a frame where the condition is false, for example under `tile:tile.shaper->latch` after the
condition becomes false, during the extra time `tile:tile.shaper->linger` adds, or under
`tile:tile.shaper->invert`. On those frames the DO side receives nothing.

When `tile:tile.shaper->invert` is the only shaper on the WHEN side, the rule fires only on
frames where the condition is false. A DO tile that needs the WHEN side's value receives no value
on any frame the rule fires, in that rule and in the child rules that use the value.

## State

Every shaper except `tile:tile.shaper->invert` and `tile:tile.shaper->mapped` keeps state, such
as a count, a time or its last input. Each placed shaper tile keeps its own, even two of the same
shaper in one rule, or two that use the same value. `tile:tile.shaper->invert` and
`tile:tile.shaper->mapped` keep no state: each frame stands on its own, and nothing resets them.

The other shapers in the tables above reset their state when the brain starts and when the brain
enters the page from another page. After a reset:

- `tile:tile.shaper->once` counts the condition as having been false, so a condition that is
  already true on the first frame makes it true.
- `tile:tile.shaper->latch`, `tile:tile.shaper->toggle` and `tile:tile.shaper->threshold` start
  false.
- `tile:tile.shaper->nth` and `tile:tile.shaper->count` start counting from 0. An input that is
  already true on the first frame counts as the first change to true.
- `tile:tile.shaper->sustained`, `tile:tile.shaper->linger` and `tile:tile.shaper->cooldown`
  forget their time: `tile:tile.shaper->sustained` starts its time on the first frame where the
  condition is true, `tile:tile.shaper->linger` forgets when the condition was last true, and
  `tile:tile.shaper->cooldown` ends its wait.
- `tile:tile.shaper->changed` returns false on the first frame, which has nothing to compare
  with.
- `tile:tile.shaper->smoothed` returns its input as it is on the first frame.
- `tile:tile.shaper->ramp` starts its rise on the first frame where its input is true.

Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`)
does not reset a shaper, and no tile resets one within a page.

## When a Shaper Evaluates Its Input

A shaper evaluates its input only on the frames where its part of the rule is evaluated:

- On a WHEN side, on the frames where that WHEN side is evaluated. In a child rule, that is only
  when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated.
- On the DO side, only on the frames where the rule fires.
- Placed after a value on the right of `tile:tile.op->and`, only on those frames where what is on
  the left of `tile:tile.op->and` is true. On the right of `tile:tile.op->or`, only on those
  frames where what is on the left of `tile:tile.op->or` is false.

Between two evaluations, a shaper does not evaluate its input. A change to true and back that happens
between them is missed: `tile:tile.shaper->once`, `tile:tile.shaper->nth` and
`tile:tile.shaper->count` do not count it, `tile:tile.shaper->toggle` does not switch, and a
`tile:tile.shaper->ramp` on the DO side goes on rising. `tile:tile.shaper->changed` compares its
input with the input from the last frame it evaluated.

The shapers with a duration, `tile:tile.shaper->sustained`, `tile:tile.shaper->linger`,
`tile:tile.shaper->cooldown`, `tile:tile.shaper->smoothed` and `tile:tile.shaper->ramp`, use
elapsed time, not the number of frames. Time keeps passing between two evaluations, and the next
evaluation counts all of it. A break in the condition that happens between two evaluations does
not start the time of `tile:tile.shaper->sustained` over.

## When the Input Is Nothing

A value can be nothing: a variable holding nothing, for example, or a sensor that returns a
value only when it finds something, on a frame where it finds nothing. `concept:nothing` has the
details.

- Every shaper at the end of the WHEN side treats **nothing** (no value at all) as false. When the condition is a single
  sensor that returns a value only when it finds something, the condition is true whenever the
  sensor finds something, even a 0, and false when it finds nothing.
- `tile:tile.shaper->count` and `tile:tile.shaper->ramp` also treat **nothing** (no value at all)
  as false, and return a number even when their input is nothing.
- `tile:tile.shaper->threshold`, `tile:tile.shaper->mapped`, `tile:tile.shaper->changed` and
  `tile:tile.shaper->smoothed` do not run on a frame where their input is nothing. They return
  nothing and keep their state, and a WHEN side that ends with one of them does not fire on that
  frame. The time of `tile:tile.shaper->smoothed` keeps running.

A parameter that is left out uses its default. A parameter whose value is nothing on a frame,
such as a variable holding nothing, keeps the shaper from running on that frame. A shaper at the
end of the WHEN side then returns false and keeps its state; a shaper placed after a value
returns nothing.

```assistant
- A shaper's number argument is arithmetic, so an operator placed after it joins the argument: b ramp 2 * 9 rises over 18 seconds. To scale the result, put the operator in front: 9 * b ramp 2. A comparison ends the argument: v smoothed 1 > 50 compares the smoothed number with 50.
- A value shaper after a comparison or a sum reads only its last operand: a > b count counts the rises of b. Write ( a > b ) count. To shape an argument's value instead of the call's result, put the value and the shaper in parentheses: mapped to ( w smoothed 1 ).
- A value shaper cannot follow the bit shapers at the end of a WHEN side: it is reported and dropped with every tile after it, so once then count cannot be written. To count the rises of a condition, write ( X ) count.
- A shaper's state belongs to its placed tile. Unless a shaper's own note says otherwise, it resets when the brain starts and when the page is entered from another page, and is kept when a page restarts itself (go to page with current page), so the first think after a page is entered is a first sample for the shapers on that page.
- A shaper samples only on thinks its part of the rule is evaluated: in a child rule only when the parent fires, on a DO side only when the rule fires. A change that comes and goes between two samples is missed. The shapers with a duration count elapsed time, not thinks, so the time between two samples counts whole.
```

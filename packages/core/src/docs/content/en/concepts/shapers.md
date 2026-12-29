# Shapers

A shaper is a tile that takes the condition or the value before it and returns a changed one. Most shapers remember what came earlier, so a rule can wait, count, or act only on a change.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->10",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xLevel0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "When score reaches 10, add 1 to level a single time, though score stays at 10 or more."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xScore0000000001",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "xScore0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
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

Without `tile:tile.shaper->once`, this rule would add 1 on every frame while `score` is 10 or more.

## Shapers for a Condition

These go at the end of the **WHEN** side. They apply to the whole condition before them, and decide when the rule fires.

| Tile | The rule fires |
| --- | --- |
| `tile:tile.shaper->once` | a single time when the condition becomes true |
| `tile:tile.shaper->invert` | while the condition is false |
| `tile:tile.shaper->latch` | from the first time the condition is true, and from then on |
| `tile:tile.shaper->toggle` | from one time the condition becomes true until the next |
| `tile:tile.shaper->nth` | every second time the condition becomes true, or every third, and so on |
| `tile:tile.shaper->sustained` | after the condition has stayed true for a set time |
| `tile:tile.shaper->linger` | while the condition is true, and for a set time after |
| `tile:tile.shaper->cooldown` | while the condition is true, but at most once in a set time |

## Shapers for a Value

These go directly after a value, such as a variable or a sensor, on either side of a rule. They return a new value in its place.

| Tile | Returns |
| --- | --- |
| `tile:tile.shaper->threshold` | true or false, from a number that fluctuates |
| `tile:tile.shaper->count` | how many times the value has become true |
| `tile:tile.shaper->mapped` | the number, converted to another range |
| `tile:tile.shaper->changed` | true when the value is different from before |
| `tile:tile.shaper->smoothed` | the number, without sudden jumps |
| `tile:tile.shaper->ramp` | a number that rises from 0 to 1 while the value is true |

They apply only to the value directly before them. To shape a whole comparison or sum, put `tile:tile.cf->open-paren` and `tile:tile.cf->close-paren` around it.

## Several in a Row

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

Each shaper takes the result of the one before it, from left to right. Here `noise` is smoothed first, then turned into true or false, and `tile:tile.shaper->once` makes the rule fire a single time.

The order matters. `tile:tile.shaper->sustained` then `tile:tile.shaper->once` fires once per long press. The other way around never fires, because `tile:tile.shaper->once` is true for a single frame only.

## When Shapers Reset

A shaper forgets what it remembers when the brain enters the page from another page. A count goes back to 0, and a wait ends.

## See Also

`concept:combining-shapers`
`concept:rule-evaluation`
`concept:pages`

```assistant
- A shaper's number argument is arithmetic, so an operator placed after it joins the argument: b ramp 2 * 9 rises over 18 seconds. To scale the result, put the operator in front: 9 * b ramp 2. A comparison ends the argument: v smoothed 1 > 50 compares the smoothed number with 50.
- A value shaper after a comparison or a sum reads only its last operand: a > b count counts the rises of b. Write ( a > b ) count. To shape an argument's value instead of the call's result, put the value and the shaper in parentheses: mapped to ( w smoothed 1 ).
- A value shaper cannot follow the bit shapers at the end of a WHEN side: it is reported and dropped with every tile after it, so once then count cannot be written. To count the rises of a condition, write ( X ) count.
- A shaper's state belongs to its placed tile. Unless a shaper's own note says otherwise, it resets when the brain starts and when the page is entered from another page, and is kept when a page restarts itself (go to page with current page), so the first think after a page is entered is a first sample for the shapers on that page.
- A shaper samples only on thinks its part of the rule is evaluated: in a child rule only when the parent fires, on a DO side only when the rule fires. A change that comes and goes between two samples is missed. The shapers with a duration count elapsed time, not thinks, so the time between two samples counts whole.
```

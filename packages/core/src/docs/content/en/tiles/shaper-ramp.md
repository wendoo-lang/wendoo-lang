```brain noframe when
{
  "tileId": "tile.shaper->ramp",
  "catalog": []
}
```

# Ramp

Returns a number that rises from 0 to 1 while its input stays true.

---

Place `tile:tile.shaper->ramp` directly after a true/false value, such as a variable or a sensor. It can stand on the **WHEN** side or the **DO** side. The duration goes directly after it.

Use it to fade something in while a button is held, or to act once something has gone on for part of a time. Put `tile:tile.shaper->mapped` after it to rise over another range, such as a brightness from 0 to 9.

## Input

A true/false value. A value of another type is treated as true or false: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. Directly after a sensor that returns a value only when it finds something, the input is true whenever the sensor finds something, even a 0, and false when it finds nothing.

## Output

A number from 0 to 1.

- 0 while the input is false.
- When the input becomes true, the output is 0 on that frame and rises at a constant rate, reaching 1 when the duration has passed.
- It stays at 1 while the input stays true, and returns to 0 on the first frame where the input is false.
- Each time the input becomes true again, the rise starts over from 0.
- It never returns nothing, even when the input is nothing.

At the end of the **WHEN** side, the rule fires on every frame where the output is not 0.

## Parameters

| Parameter   | Type     | Description                                                          |
| ----------- | -------- | -------------------------------------------------------------------- |
| (anonymous) | `Number` | How long the rise from 0 to 1 takes, in seconds. Optional. Default: `1`. |

- With 0 or a negative number, the output is 1 on every frame where the input is true.
- The duration is evaluated every frame, so it can be a variable.

## Behavior

- Timing uses elapsed time, not the number of frames. The rise counts all the time since the input became true, even when its rule was not evaluated or did not fire in between.
- It evaluates its input only on frames where it runs. On the **DO** side, that is only when its rule fires, so it does not notice the input becoming false and true again between two firings, and the rise goes on.
- An input that is already true on the first frame after the brain starts or the page is entered starts the rise on that frame.
- Entering the page from another page resets it. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not.
- Each `tile:tile.shaper->ramp` tile keeps its own state, even two in the same rule.
- If the duration is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame and returns nothing.
- When it ends the WHEN side, the **DO** side receives its output.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xFade00000000001",
        "tile.op->assign",
        "tile.var->xPressed00000001",
        "tile.shaper->ramp",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "children": [],
      "comment": "While pressed is true, fade climbs from 0 to 1 over 2 seconds. It goes back to 0 when pressed turns false."
    },
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xPressed00000001",
        "tile.shaper->ramp",
        "tile.literal->number:<number>->2[time_seconds]",
        "tile.shaper->mapped",
        "tile.parameter->from",
        "tile.literal->number:<number>->0",
        "tile.parameter->input-to",
        "tile.literal->number:<number>->1",
        "tile.parameter->as",
        "tile.literal->number:<number>->0",
        "tile.parameter->output-to",
        "tile.literal->number:<number>->9"
      ],
      "children": [],
      "comment": "The same climb on a scale from 0 to 9."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPressed00000001",
      "varName": "pressed",
      "varType": "boolean:<boolean>",
      "uniqueId": "xPressed00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFade00000000001",
      "varName": "fade",
      "varType": "number:<number>",
      "uniqueId": "xFade00000000001"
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
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0",
      "valueType": "number:<number>",
      "value": 0,
      "valueLabel": "0",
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
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->9",
      "valueType": "number:<number>",
      "value": 9,
      "valueLabel": "9",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.shaper->mapped`
`tile:tile.shaper->sustained`
`tile:tile.shaper->smoothed`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Returns a level: 0 on a think the value before it is false; while it is true, the share of the duration gone by since the think it turned true, exactly 1 from the end of the duration on. With 0 or less it returns 1 on every true think.
- It reads the truthiness of the value before it, or the presence of a sensor that reads something only when it finds it (a found 0 counts as true, nothing as false). It is run on every read, so it returns a number even when the value is nothing.
- It runs on the clock, not on a count of thinks: a gap between reads counts whole. On a DO side it is read only on thinks its rule fires, so a fall and rise between two firings is missed and the climb goes on.
- A value true on the first think after a reset starts the climb there. Entering the page from another page resets it; restart page keeps it. Each placed ramp keeps its own.
- To rehearse it, stage the value true for many thinks: its dispatch output reaches 1 after the duration in thinks.
```

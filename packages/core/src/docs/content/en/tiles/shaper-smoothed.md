```brain noframe when
{
  "tileId": "tile.shaper->smoothed",
  "catalog": []
}
```

# Smoothed

Returns a number that moves gradually toward the number before it, instead of jumping when that number jumps. Use it to steady a reading that fluctuates, or to make a change gradual.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xLight0000000001",
        "tile.shaper->smoothed",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "children": [],
      "comment": "Level follows light, taking 2 seconds to catch up with each change."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->smoothed",
        "tile.op->gt",
        "tile.literal->number:<number>->50"
      ],
      "do": [
        "tile.var->xAlarm0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "Turn the alarm on when noise stays loud, not for one loud moment."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLight0000000001",
      "varName": "light",
      "varType": "number:<number>",
      "uniqueId": "xLight0000000001"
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
      "tileId": "tile.var->xAlarm0000000001",
      "varName": "alarm",
      "varType": "boolean:<boolean>",
      "uniqueId": "xAlarm0000000001"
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
      "tileId": "tile.literal->number:<number>->50",
      "valueType": "number:<number>",
      "value": 50,
      "valueLabel": "50",
      "displayFormat": "default"
    }
  ]
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Number` | How long the result takes to reach a new number, in seconds. Optional, defaults to `0.5`. |

## Good to Know

- A longer time makes the result steadier, but slower to follow a real change.

## See Also

`tile:tile.shaper->threshold`
`tile:tile.shaper->ramp`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Returns a level: a number that moves in a straight line from its last output to its input and equals the input exactly one duration after the input last changed; a change on the way starts a new line from where the output stands. An input that changes on every think moves the output each think by the share of the duration the think took, which damps noise. With 0 or less it passes the input through.
- It runs on the clock, not on a count of thinks: a gap between reads counts whole, as on a DO side whose rule was quiet.
- The first think after a reset returns the input. Entering the page from another page resets it; restart page keeps it. Each placed smoothed keeps its own.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, smoothed is not run, returns nothing, and the rule does not fire.
```

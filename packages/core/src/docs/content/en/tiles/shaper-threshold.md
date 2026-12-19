```brain noframe when
{
  "tileId": "tile.shaper->threshold",
  "catalog": []
}
```

# Threshold

Turns a number into true or false, without flickering.

---

Place `tile:tile.shaper->threshold` right after a number, such as a variable or a sensor. It gives true or false: true once the number goes high enough, and false once it comes back low enough.

## Why two lines

A number that comes from the world, such as a distance or a light level, wobbles. With one line at 50, a number that hovers around 50 crosses it back and forth, and the result flips between true and false again and again.

`tile:tile.shaper->threshold` uses two lines. It becomes true once the number reaches the high line, and stays true until the number falls all the way to the low line. A small wobble between the two lines changes nothing.

- **`tile:tile.parameter->above`** sets the high line: `tile:tile.shaper->threshold` becomes true when the number is at or above it.
- **`tile:tile.parameter->below`** sets the low line: `tile:tile.shaper->threshold` becomes false when the number is at or below it.
- **Leave out `tile:tile.parameter->below`** and the low line sits a tenth of the high line's size under it: with the high line at 60, the low line is 54.
- **Leave out `tile:tile.parameter->above`** for a number that runs from 0 to 1, such as `tile:tile.sensor->random`.

The two words can go in either order.

- **It starts false.** On the first check, it is true only if the number is already at or above the high line.
- **Arriving at the page from another page makes it false again.** Restarting the page with `tile:tile.actuator->restart-page` keeps its answer.
- **Each `tile:tile.shaper->threshold` is separate.** Two of them each keep their own answer.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->threshold",
        "tile.parameter->above",
        "tile.literal->number:<number>->60",
        "tile.parameter->below",
        "tile.literal->number:<number>->40"
      ],
      "do": [
        "tile.var->xFan000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When noise reaches 60, turn the fan on."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xFan000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "Turn it off only once noise is back down to 40."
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
      "tileId": "tile.var->xFan000000000001",
      "varName": "fan",
      "varType": "boolean:<boolean>",
      "uniqueId": "xFan000000000001"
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
    }
  ]
}
```

## See Also

`tile:tile.shaper->count`
`tile:tile.shaper->once`
`concept:trigger-modes`

```assistant
- Gives a level, not a change: the rule fires on every think it gives true. Put once after threshold to act once each time it becomes true.
- True when the number is at or above the high line, set by above; false when it is at or below the low line, set by below; between the lines it keeps its last answer.
- Left out, the low line is the high line less a tenth of the high line's size: 54 for a high line of 60.
- It starts false. Entering the page from another page sets it back to false; restart page keeps its answer.
- A low line at or above the high line leaves one line: true exactly when the number is at or above the high line.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, threshold is not run, gives nothing and keeps its answer, and the rule does not fire. Once after it fires again when it next gives true.
- To rehearse it, stage the number past the high line, then back between the two lines, then down to the low line: expect true, still true, then false.
```

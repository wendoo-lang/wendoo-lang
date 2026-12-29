```brain noframe when
{
  "tileId": "tile.shaper->threshold",
  "catalog": []
}
```

# Threshold

Returns true or false from a number: true once the number reaches an upper threshold, false once it falls to a lower threshold. In between, the result stays as it was.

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

A number from the world, such as a distance or a light level, rarely holds still. Compared with a single value, it can flip between true and false many times a second. The gap between the two thresholds prevents that.

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| `tile:tile.parameter->above` | `Number` | The upper threshold. Optional, defaults to `0.5`. |
| `tile:tile.parameter->below` | `Number` | The lower threshold. Optional, defaults to a little under the upper one: 54 for an upper threshold of 60. |

## Good to Know

- The rule fires on every frame while the result is true. Add `tile:tile.shaper->once` to fire only when it becomes true.
- The result starts false, and goes back to false when the page is entered.

## See Also

`tile:tile.shaper->smoothed`
`tile:tile.shaper->once`
`concept:shapers`

```assistant
- Returns a level, not a change: the rule fires on every think it returns true. Put once after it to act once each time it becomes true.
- True when the number is at or above the upper threshold, set by above; false when at or below the lower threshold, set by below; between the two it keeps its last answer.
- With below left out, the lower threshold is the upper less a tenth of its size: 54 for an upper of 60.
- It starts false. Entering the page from another page sets it back to false; restart page keeps its answer.
- A lower threshold at or above the upper leaves only the upper: true exactly when the number is at or above it.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, threshold is not run, returns nothing and keeps its answer, and the rule does not fire. Once after it fires again when it next returns true.
```

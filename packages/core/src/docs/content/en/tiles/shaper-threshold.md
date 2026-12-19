```brain noframe when
{
  "tileId": "tile.shaper->threshold",
  "catalog": []
}
```

# Threshold

Returns true or false from a number: true once the number reaches an upper threshold, false once it falls to a lower threshold.

---

Place `tile:tile.shaper->threshold` directly after a number, such as a variable or a sensor. It can stand on the **WHEN** side or the **DO** side.

## Input

A number. A value of another type is converted to a number where it can be: true becomes 1, false becomes 0, and text such as `"42"` becomes the number it spells. Otherwise the editor reports a problem.

If the input is nothing on a frame, `tile:tile.shaper->threshold` does not run on that frame. It returns nothing and keeps its state, and a WHEN side that ends with it does not fire. `concept:nothing` has the details.

## Output

True or false.

- True when the number is at or above the upper threshold.
- False when the number is at or below the lower threshold.
- Between the two thresholds, the same as on the frame before.

At the end of the **WHEN** side, the rule fires on every frame while the output is true. Put `tile:tile.shaper->once` after it to fire only on the frame where it becomes true.

## Why it uses two thresholds

A number from the world, such as a distance or a light level, fluctuates. With a single threshold at 50, a number that hovers around 50 crosses it back and forth, and the result flips between true and false again and again.

`tile:tile.shaper->threshold` becomes true when the number reaches the upper threshold, and stays true until the number falls to the lower threshold. A fluctuation between the two does not change the output.

## Parameters

| Parameter                     | Type     | Description                                                                                                                                                                                                                                         |
| ----------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.parameter->above` | `Number` | The upper threshold, in the same unit as the input. Optional. Default: `0.5`, which suits a number from 0 to 1 such as `tile:tile.sensor->random`.                                                                                                |
| `tile:tile.parameter->below` | `Number` | The lower threshold, in the same unit as the input. Optional. Default: the upper threshold minus a tenth of its distance from 0: `54` for an upper threshold of 60, `0.45` for 0.5, and `-3.3` for -3. With an upper threshold of 0, the lower threshold is also 0. |

- With the lower threshold at or above the upper threshold, only the upper one counts: the output is true exactly when the number is at or above it.
- Both are evaluated every frame, so either can be a variable.

## Behavior

- The output starts false. On the first frame after the brain starts or the page is entered, it is true only if the number is already at or above the upper threshold.
- Entering the page from another page resets it to false. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not.
- Each `tile:tile.shaper->threshold` tile keeps its own state, even two that use the same number.
- It evaluates its input only on frames where it runs. On the **DO** side, that is only when its rule fires.
- If a parameter is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame and returns nothing.
- When it ends the WHEN side, the **DO** side receives its output.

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
`concept:shapers`
`concept:combining-shapers`

```assistant
- Returns a level, not a change: the rule fires on every think it returns true. Put once after it to act once each time it becomes true.
- True when the number is at or above the upper threshold, set by above; false when at or below the lower threshold, set by below; between the two it keeps its last answer.
- With below left out, the lower threshold is the upper less a tenth of its size: 54 for an upper of 60.
- It starts false. Entering the page from another page sets it back to false; restart page keeps its answer.
- A lower threshold at or above the upper leaves only the upper: true exactly when the number is at or above it.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, threshold is not run, returns nothing and keeps its answer, and the rule does not fire. Once after it fires again when it next returns true.
- To rehearse it, stage the number past the upper threshold, back between the two, then down to the lower: expect true, still true, then false.
```

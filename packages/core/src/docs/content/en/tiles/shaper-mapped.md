```brain noframe when
{
  "tileId": "tile.shaper->mapped",
  "catalog": []
}
```

# Mapped

Returns a number converted from one range to another: a number in the input range becomes the matching number in the output range.

---

Place `tile:tile.shaper->mapped` directly after a number, such as a variable or a sensor. It can stand on the **WHEN** side or the **DO** side. For example, `mapped from 0 to 100 as 0 to 9` converts a distance from 0 to 100 into a brightness from 0 to 9.

## Input

A number. A value of another type is converted to a number where it can be: true becomes 1, false becomes 0, and text such as `"42"` becomes the number it spells. Otherwise the editor reports a problem.

If the input is nothing on a frame, `tile:tile.shaper->mapped` does not run on that frame. It returns nothing, and a WHEN side that ends with it does not fire. `concept:nothing` has the details.

## Output

A number in the output range.

- A number at the start of the input range returns the start of the output range, and a number at the end returns the end.
- A number between them returns the number the same fraction of the way along the output range. From 0 to 100 as 0 to 9, an input of 50 returns 4.5.
- A number past either end of the input range returns that end of the output range. The output never leaves the output range.
- Without `tile:tile.parameter->as` and the second `to`, the output range is 0 to 1, so the output is how far along the input range the number is: 0 at the start, 0.5 halfway, 1 at the end.

The output is not rounded to a whole number.

## Parameters

| Parameter                         | Type     | Description                                                                                                               |
| --------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.parameter->from`       | `Number` | The start of the input range, in the unit of the input. Optional. Default: `0`.                                          |
| `tile:tile.parameter->input-to`  | `Number` | The end of the input range, in the unit of the input. Required: the editor reports a problem until it is placed.          |
| `tile:tile.parameter->as`         | `Number` | The start of the output range. Optional. Default: `0`.                                                                   |
| `tile:tile.parameter->output-to` | `Number` | The end of the output range. Optional. Default: `1`.                                                                     |

Both `to` tiles read "to": the first `to` is the end of the input range, and the second is the end of the output range. `tile:tile.parameter->as` and the second `to` can be placed only after the first `to` has its number.

- A range can be reversed. `as 9 to 0` returns 9 at the start of the input range and 0 at the end. A reversed input range, such as `from 100 to 0`, reverses the output too.
- If the input range starts and ends at the same number, the output is always the start of the output range.
- The parameters are evaluated every frame, so any of them can be a variable.

## Behavior

- It keeps no state. The same input and parameters always return the same output, and nothing resets it.
- If a parameter is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame and returns nothing.
- At the end of the **WHEN** side, the rule fires on every frame where the output is not 0. When the number before it is a single sensor that returns a value only when it finds something, the rule fires whenever the sensor finds something, even when the output is 0.
- When it ends the WHEN side, the **DO** side receives its output.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xNoise0000000001",
        "tile.shaper->mapped",
        "tile.parameter->from",
        "tile.literal->number:<number>->0",
        "tile.parameter->input-to",
        "tile.literal->number:<number>->100",
        "tile.parameter->as",
        "tile.literal->number:<number>->0",
        "tile.parameter->output-to",
        "tile.literal->number:<number>->9"
      ],
      "children": [],
      "comment": "Level runs from 0 to 9 as noise runs from 0 to 100."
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
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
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
      "tileId": "tile.literal->number:<number>->100",
      "valueType": "number:<number>",
      "value": 100,
      "valueLabel": "100",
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

`tile:tile.shaper->threshold`
`tile:tile.parameter->input-to`
`tile:tile.parameter->output-to`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Two tiles read to: the input to (tile.parameter->input-to) ends the scale the number comes in on and must be placed; the output to (tile.parameter->output-to) ends the scale the answer goes out on. As and the output to are offered only once the input to has its number; after that the words go in any order.
- Returns a level and keeps no state: nothing resets it, and each think's answer depends on that think's number alone.
- A number at or past an end of the input scale returns that end of the output scale exactly; between them the answer is proportional. A scale written backwards on either side turns the answer around. An input scale with both ends equal always returns the as end.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, mapped is not run, returns nothing, and the rule does not fire.
- To rehearse it, stage the number at each end of the input scale and halfway: expect the two ends of the output scale and the middle between them.
```

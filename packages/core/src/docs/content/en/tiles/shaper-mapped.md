```brain noframe when
{
  "tileId": "tile.shaper->mapped",
  "catalog": []
}
```

# Mapped

Converts a number from one range to another. With an input range of 0 to 100 and an output range of 0 to 9, an input of 50 returns 4.5.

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

## Parameters

There are two `to` tiles. The first ends the input range, and the second ends the output range.

| Parameter | Type | Description |
| --- | --- | --- |
| `tile:tile.parameter->from` | `Number` | The start of the input range. Optional, defaults to `0`. |
| `tile:tile.parameter->input-to` | `Number` | The end of the input range. Required. |
| `tile:tile.parameter->as` | `Number` | The start of the output range. Optional, defaults to `0`. |
| `tile:tile.parameter->output-to` | `Number` | The end of the output range. Optional, defaults to `1`. |

## Good to Know

- The result never leaves the output range, even when the input leaves the input range.
- A range can run backwards. With an output range of 9 to 0, the result falls as the input rises.

## See Also

`tile:tile.shaper->ramp`
`tile:tile.shaper->threshold`
`concept:shapers`

```assistant
- Two tiles read to: the input to (tile.parameter->input-to) ends the scale the number comes in on and must be placed; the output to (tile.parameter->output-to) ends the scale the answer goes out on. As and the output to are offered only once the input to has its number; after that the words go in any order.
- Returns a level and keeps no state: nothing resets it, and each think's answer depends on that think's number alone.
- A number at or past an end of the input scale returns that end of the output scale exactly; between them the answer is proportional. A scale written backwards on either side turns the answer around. An input scale with both ends equal always returns the as end.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, mapped is not run, returns nothing, and the rule does not fire.
```

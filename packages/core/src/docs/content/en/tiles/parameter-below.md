```brain noframe when
{
  "tileId": "tile.parameter->below",
  "catalog": []
}
```

# Below

Sets the lower threshold of `tile:tile.shaper->threshold`: the number at which its result goes back to false. Optional, defaults to a little under the upper threshold: 54 for an upper threshold of 60.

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

`tile:tile.shaper->threshold`
`tile:tile.parameter->above`

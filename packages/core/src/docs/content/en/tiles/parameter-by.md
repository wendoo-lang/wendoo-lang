```brain noframe when
{
  "tileId": "tile.parameter->by",
  "catalog": []
}
```

# By

Sets the smallest change of a number that makes `tile:tile.shaper->changed` return true. Optional. Without it, any change counts.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->changed",
        "tile.parameter->by",
        "tile.literal->number:<number>->10"
      ],
      "do": [
        "tile.var->xSteps0000000001",
        "tile.op->assign",
        "tile.var->xSteps0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Add 1 to steps each time noise has moved by 10 or more, up or down."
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
      "tileId": "tile.var->xSteps0000000001",
      "varName": "steps",
      "varType": "number:<number>",
      "uniqueId": "xSteps0000000001"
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
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.shaper->changed`

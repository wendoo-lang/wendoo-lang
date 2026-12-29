```brain noframe when
{
  "tileId": "tile.op->lt",
  "catalog": []
}
```

# Less Than

Returns true when the number on its left is less than the number on its right. When the two are equal, it returns false.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xHealth000000001",
        "tile.op->lt",
        "tile.literal->number:<number>->20"
      ],
      "do": [
        "tile.var->xLow000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When health is less than 20, sets low to true."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xLow000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "Otherwise, sets low to false."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xHealth000000001",
      "varName": "health",
      "varType": "number:<number>",
      "uniqueId": "xHealth000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLow000000000001",
      "varName": "low",
      "varType": "boolean:<boolean>",
      "uniqueId": "xLow000000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->20",
      "valueType": "number:<number>",
      "value": 20,
      "valueLabel": "20",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->le`
`tile:tile.op->gt`
`concept:operators`

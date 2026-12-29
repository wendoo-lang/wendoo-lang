```brain noframe when
{
  "tileId": "tile.op->le",
  "catalog": []
}
```

# Less Than or Equal To

Returns true when the number on its left is less than the number on its right, or equal to it.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xFuel00000000001",
        "tile.op->le",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xEmpty0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When fuel is 0 or less, sets empty to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFuel00000000001",
      "varName": "fuel",
      "varType": "number:<number>",
      "uniqueId": "xFuel00000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xEmpty0000000001",
      "varName": "empty",
      "varType": "boolean:<boolean>",
      "uniqueId": "xEmpty0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0",
      "valueType": "number:<number>",
      "value": 0,
      "valueLabel": "0",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.op->lt`
`tile:tile.op->ge`
`concept:operators`

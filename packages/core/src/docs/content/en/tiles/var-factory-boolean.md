```brain noframe
{ "tile": "${tileId}" }
```

# Create a Boolean Variable

Creates a variable that holds `true` or `false`, under a name you choose. It starts as `false`.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLives0000000001",
        "tile.op->eq",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xOver00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When lives is 0, sets over to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLives0000000001",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "xLives0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xOver00000000001",
      "varName": "over",
      "varType": "boolean:<boolean>",
      "uniqueId": "xOver00000000001"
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

Once created, the variable is in the tile picker under its name. It keeps its value when the brain goes to another page.

A true/false variable can be the whole **WHEN** side of a rule: the rule fires while the variable is true.

## See Also

`tile:tile.op->assign`
`concept:variables`
`concept:data-types`

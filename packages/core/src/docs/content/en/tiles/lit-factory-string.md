```brain noframe
{ "tile": "${tileId}" }
```

# Create a Text Tile

Creates a tile that holds text you type.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xAnswer000000001",
        "tile.op->eq",
        "tile.literal->string:<string>->yes"
      ],
      "do": [
        "tile.var->xAgreed000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When answer is the text yes, sets agreed to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAnswer000000001",
      "varName": "answer",
      "varType": "string:<string>",
      "uniqueId": "xAnswer000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAgreed000000001",
      "varName": "agreed",
      "varType": "boolean:<boolean>",
      "uniqueId": "xAgreed000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->yes",
      "valueType": "string:<string>",
      "value": "yes",
      "valueLabel": "yes",
      "displayFormat": "default"
    }
  ]
}
```

The tile `yes` is a text tile. The text in a tile never changes. To use other text, replace the tile with a new one.

## See Also

`concept:literals`
`concept:data-types`

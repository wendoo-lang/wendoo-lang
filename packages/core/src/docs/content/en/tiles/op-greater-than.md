```brain noframe when
{
  "tileId": "tile.op->gt",
  "catalog": []
}
```

# Greater Than

Returns true when the number on its left is greater than the number on its right. When the two are equal, it returns false.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->gt",
        "tile.var->xBest00000000001"
      ],
      "do": [
        "tile.var->xBest00000000001",
        "tile.op->assign",
        "tile.var->xScore0000000001"
      ],
      "children": [],
      "comment": "When score is greater than best, sets best to score."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xScore0000000001",
      "varName": "score",
      "varType": "number:<number>",
      "uniqueId": "xScore0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xBest00000000001",
      "varName": "best",
      "varType": "number:<number>",
      "uniqueId": "xBest00000000001"
    }
  ]
}
```

## See Also

`tile:tile.op->ge`
`tile:tile.op->lt`
`concept:operators`

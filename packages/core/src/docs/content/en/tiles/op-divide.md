```brain noframe do
{ "tile": "${tileId}" }
```

# Divided By

Returns the number on its left divided by the number on its right. Dividing by 0 returns **nothing**, which means there is no value at all.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xAverage00000001",
        "tile.op->assign",
        "tile.var->xTotal0000000001",
        "tile.op->div",
        "tile.var->xCount0000000001"
      ],
      "children": [],
      "comment": "On every frame, sets average to total divided by count. While count is 0, average holds nothing."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xAverage00000001",
      "varName": "average",
      "varType": "number:<number>",
      "uniqueId": "xAverage00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xTotal0000000001",
      "varName": "total",
      "varType": "number:<number>",
      "uniqueId": "xTotal0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
    }
  ]
}
```

## Good to Know

- The result keeps its fraction: 9 divided by 2 returns 4.5. For the remainder, use `tile:tile.op->mod`.
- Division comes before addition and subtraction. To add first, use parentheses.

## See Also

`tile:tile.op->mul`
`tile:tile.op->mod`
`concept:nothing`
`concept:operators`

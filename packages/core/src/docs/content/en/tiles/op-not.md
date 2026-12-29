```brain noframe do
{ "tile": "${tileId}" }
```

# Not

Returns true when the value after it is false, and false when it is true. It applies only to the one value directly after it.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.op->not",
        "tile.var->xPaused000000001"
      ],
      "do": [
        "tile.var->xCount0000000001",
        "tile.op->assign",
        "tile.var->xCount0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every frame where paused is false, adds 1 to count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPaused000000001",
      "varName": "paused",
      "varType": "boolean:<boolean>",
      "uniqueId": "xPaused000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    }
  ]
}
```

## Good to Know

- NOT in front of a comparison does not reverse the comparison: NOT `score` less than 3 means ( NOT `score` ) less than 3. Use the opposite comparison, `score` greater than or equal to 3, or write NOT ( `score` less than 3 ).
- To reverse the whole **WHEN** side, you can also put `tile:tile.shaper->invert` at its end.

## See Also

`tile:tile.op->and`
`tile:tile.op->or`
`tile:tile.shaper->invert`
`tile:tile.cf->open-paren`

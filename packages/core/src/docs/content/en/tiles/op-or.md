```brain noframe do
{ "tile": "${tileId}" }
```

# Or

Returns true when the value on either side is true, or both are. The value on its right is evaluated only when the value on its left is false.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLives0000000001",
        "tile.op->eq",
        "tile.literal->number:<number>->0",
        "tile.op->or",
        "tile.var->xSeconds00000001",
        "tile.op->le",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xOver00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When lives is 0, or seconds is 0 or less, sets over to true."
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
      "tileId": "tile.var->xSeconds00000001",
      "varName": "seconds",
      "varType": "number:<number>",
      "uniqueId": "xSeconds00000001"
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

## Good to Know

- Write a whole condition on each side. `lives` equal to 1 OR 2 is always true, because the number 2 by itself counts as true. Write `lives` equal to 1 OR `lives` equal to 2.
- A timer or a shaper on the right is evaluated only on frames where the left side is false. To have it evaluated on every frame, put it on the left.
- AND comes before OR: `a` OR `b` AND `c` means `a` OR ( `b` AND `c` ).

## See Also

`tile:tile.op->and`
`tile:tile.op->not`
`concept:operators`

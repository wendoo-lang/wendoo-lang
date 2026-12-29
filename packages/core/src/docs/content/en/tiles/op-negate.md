```brain noframe do
{ "tile": "${tileId}" }
```

# Negative

Reverses the sign of the number after it: 4 becomes -4, and -4 becomes 4.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xBounced00000001",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xSpeed0000000001",
        "tile.op->assign",
        "tile.op->neg",
        "tile.var->xSpeed0000000001"
      ],
      "children": [],
      "comment": "Each time bounced becomes true, reverses the sign of speed, so 4 becomes -4 and -4 becomes 4."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xBounced00000001",
      "varName": "bounced",
      "varType": "boolean:<boolean>",
      "uniqueId": "xBounced00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSpeed0000000001",
      "varName": "speed",
      "varType": "number:<number>",
      "uniqueId": "xSpeed0000000001"
    }
  ]
}
```

## Good to Know

- It applies only to the one value directly after it: negative 2 plus 3 returns 1. To reverse a whole sum, use parentheses: negative ( 2 plus 3 ) returns -5.
- To subtract one number from another, use `tile:tile.op->sub`.

## See Also

`tile:tile.op->sub`
`tile:tile.cf->open-paren`
`concept:operators`

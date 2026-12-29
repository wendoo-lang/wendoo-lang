```brain noframe when
{
  "tileId": "tile.op->eq",
  "catalog": []
}
```

# Equal To

Returns true when the value on its left is equal to the value on its right. To test whether a value is **nothing**, which means there is no value at all, compare it with the `tile:tile.literal->nil:<nil>->nil` tile.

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
      "comment": "When answer is the text yes, sets agreed to true. Yes with a capital Y does not count."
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

## Good to Know

- Capital letters and spaces count: `"Yes"` is not equal to `"yes"`.
- Numbers with a fraction can be a tiny amount off, so 0.1 plus 0.2 may not equal 0.3. Compare them with `tile:tile.op->le` or `tile:tile.op->ge` instead.

## See Also

`tile:tile.op->ne`
`tile:tile.op->ge`
`concept:nothing`
`concept:operators`

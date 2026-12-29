```brain noframe do
{ "tile": "${tileId}" }
```

# Modulo

Returns the remainder of dividing the number on its left by the number on its right: 7 modulo 3 returns 1. Modulo 0 returns **nothing**, which means there is no value at all.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xCount0000000001",
        "tile.op->mod",
        "tile.literal->number:<number>->2",
        "tile.op->eq",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xEven00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When count is an even number, sets even to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xEven00000000001",
      "varName": "even",
      "varType": "boolean:<boolean>",
      "uniqueId": "xEven00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "default"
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
        "tile.sensor->sensor.timeout"
      ],
      "do": [
        "tile.var->xStep00000000001",
        "tile.op->assign",
        "tile.cf->open-paren",
        "tile.var->xStep00000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1",
        "tile.cf->close-paren",
        "tile.op->mod",
        "tile.literal->number:<number>->4"
      ],
      "children": [],
      "comment": "Once per second, moves step to the next of 0, 1, 2 and 3, and from 3 back to 0."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xStep00000000001",
      "varName": "step",
      "varType": "number:<number>",
      "uniqueId": "xStep00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->4",
      "valueType": "number:<number>",
      "value": 4,
      "valueLabel": "4",
      "displayFormat": "default"
    }
  ]
}
```

## Good to Know

- Modulo comes before addition and subtraction. That is why the second example puts `step` plus 1 in parentheses.

## See Also

`tile:tile.op->div`
`tile:tile.cf->open-paren`
`concept:operators`

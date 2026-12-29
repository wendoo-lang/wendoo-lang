```brain noframe do
{ "tile": "${tileId}" }
```

# Gets

Sets the variable on its left to the value on its right. It can also set a field of a value, such as the x of a position.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xScore0000000001",
        "tile.op->assign",
        "tile.literal->number:<number>->0"
      ],
      "children": [],
      "comment": "When the page is entered, sets score to 0."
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
        "tile.var->ibWFtpaeKzpyyB6b",
        "tile.op->assign",
        "tile.var->ibWFtpaeKzpyyB6b",
        "tile.op->sub",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Once per second, sets countdown to countdown minus 1."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->ibWFtpaeKzpyyB6b",
      "varName": "countdown",
      "varType": "number:<number>",
      "uniqueId": "ibWFtpaeKzpyyB6b"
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

- The variable keeps its value until a rule sets it again. Rules lower on the page read the new value on the same frame.
- The value is converted to the variable's type: a text variable set to 7 holds `"7"`.
- To set two variables at once, chain them: `score` gets `bonus` gets 0 sets both to 0.

## See Also

`concept:variables`
`concept:data-types`
`concept:rule-evaluation`

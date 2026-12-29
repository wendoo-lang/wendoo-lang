```brain noframe do
{ "tiles": ["tile.cf->open-paren", "tile.cf->close-paren"] }
```

# Parentheses

Group tiles into one value, which is worked out before the operators outside the parentheses are applied.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xAverage00000001",
        "tile.op->assign",
        "tile.cf->open-paren",
        "tile.var->xFirst0000000001",
        "tile.op->add",
        "tile.var->xSecond000000001",
        "tile.cf->close-paren",
        "tile.op->div",
        "tile.literal->number:<number>->2"
      ],
      "children": [],
      "comment": "When the page is entered, sets average to first plus second, divided by 2."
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
      "tileId": "tile.var->xFirst0000000001",
      "varName": "first",
      "varType": "number:<number>",
      "uniqueId": "xFirst0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSecond000000001",
      "varName": "second",
      "varType": "number:<number>",
      "uniqueId": "xSecond000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "default"
    }
  ]
}
```

Without the parentheses, only `second` would be divided by 2, because division comes before addition.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.op->not",
        "tile.cf->open-paren",
        "tile.var->xPaused000000001",
        "tile.op->or",
        "tile.var->xOver00000000001",
        "tile.cf->close-paren"
      ],
      "do": [
        "tile.var->xCount0000000001",
        "tile.op->assign",
        "tile.var->xCount0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every frame where neither paused nor over is true, adds 1 to count."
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
      "tileId": "tile.var->xOver00000000001",
      "varName": "over",
      "varType": "boolean:<boolean>",
      "uniqueId": "xOver00000000001"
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

Without the parentheses, NOT would apply to `paused` alone.

## Good to Know

- A shaper placed after the closing parenthesis applies to the whole value inside.

## See Also

`concept:operators`
`tile:tile.op->not`
`concept:shapers`

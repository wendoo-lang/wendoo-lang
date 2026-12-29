```brain noframe do
{ "tile": "${tileId}" }
```

# Plus

Adds two numbers. With text on its left, it joins the two values into one text value instead.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->add",
        "tile.var->xBonus0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->100"
      ],
      "do": [
        "tile.var->xWon000000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When score plus bonus is 100 or more, sets won to true."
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
      "tileId": "tile.var->xBonus0000000001",
      "varName": "bonus",
      "varType": "number:<number>",
      "uniqueId": "xBonus0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xWon000000000001",
      "varName": "won",
      "varType": "boolean:<boolean>",
      "uniqueId": "xWon000000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->100",
      "valueType": "number:<number>",
      "value": 100,
      "valueLabel": "100",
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
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xLabel0000000001",
        "tile.op->assign",
        "tile.literal->string:<string>->Level ",
        "tile.op->add",
        "tile.var->xLevel0000000001"
      ],
      "children": [],
      "comment": "When the page is entered, sets label to the text Level followed by the number in level, such as Level 2."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLabel0000000001",
      "varName": "label",
      "varType": "string:<string>",
      "uniqueId": "xLabel0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Level ",
      "valueType": "string:<string>",
      "value": "Level ",
      "valueLabel": "Level ",
      "displayFormat": "default"
    }
  ]
}
```

## Good to Know

- The value on the left decides: `"Score: "` plus 7 returns `"Score: 7"`, but 7 plus `"Score: "` returns 7. To build text, start with text.
- Joining adds no space. Put one inside the text, as in `"Score: "`.
- Plus works from left to right, so `"Level "` plus 1 plus 2 returns `"Level 12"`.

## See Also

`tile:tile.op->sub`
`tile:tile.op->mul`
`concept:operators`
`concept:data-types`

```brain noframe
{ "tile": "${tileId}" }
```

# Create a Text Variable

Creates a variable that holds text, under a name you choose. It starts as empty text, `""`.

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

Once created, the variable is in the tile picker under its name. It keeps its value when the brain goes to another page.

## See Also

`tile:tile.op->assign`
`concept:variables`
`concept:data-types`

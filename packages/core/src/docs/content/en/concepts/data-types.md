# Data Types

Every value has a data type: the kind of value it is. The three main ones are numbers, true/false values and text. A value of one type is converted to another when a tile needs it.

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
      "comment": "Joins a text value and a number: when level is 2, label becomes \"Level 2\"."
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

## The Main Types

| Type | Examples | A variable starts at |
| --- | --- | --- |
| Number | `3`, `0.5`, `-2` | `0` |
| True/false, also called **boolean** | `true`, `false` | `false` |
| Text | `"hello"` | `""` (empty text) |

An app can add types of its own for the things in its world.

## Converting Between Types

| From | To | Result |
| --- | --- | --- |
| Number | True/false | 0 becomes `false`. Any other number becomes `true`. |
| Number | Text | `7` becomes `"7"`. |
| True/false | Number | `true` becomes `1`, and `false` becomes `0`. |
| True/false | Text | `true` becomes `"true"`. |
| Text | Number | `"42"` becomes `42`. Text that does not start with a number becomes `0`. |
| Text | True/false | Empty text becomes `false`. Any other text becomes `true`. |

## See Also

`concept:variables`
`concept:operators`
`concept:nothing`

# Literals

A literal is a tile that holds one fixed value, such as `10`, `"hello"` or `true`. Use a literal for a value you know in advance, and a variable for one that changes while the brain runs.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xDistance0000001",
        "tile.op->lt",
        "tile.literal->number:<number>->1.5"
      ],
      "do": [
        "tile.var->xNear00000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "When distance is under 1.5, sets near to true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDistance0000001",
      "varName": "distance",
      "varType": "number:<number>",
      "uniqueId": "xDistance0000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNear00000000001",
      "varName": "near",
      "varType": "boolean:<boolean>",
      "uniqueId": "xNear00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1.5",
      "valueType": "number:<number>",
      "value": 1.5,
      "valueLabel": "1.5",
      "displayFormat": "default"
    }
  ]
}
```

Here `1.5` and `true` are literals, and `distance` and `near` are variables.

## Numbers and Text

To make a number tile, choose `tile:tile.lit.factory->number` in the tile picker and type the number. For text, choose `tile:tile.lit.factory->string`. `concept:typing-tiles` shows a quicker way.

To use a different value later, select the tile and create a new one in its place.

## Display Formats

A number tile can show its value in another way, such as a percentage or a time. Choose **+ Display format** when you create the tile, or **Edit Format** in the menu of a tile already in a rule.

The format changes only how the number looks. A tile that shows `50%` holds `0.5`, and one that shows `250ms` holds `0.25`.

## Ready-Made Literals

`tile:tile.literal->boolean:<boolean>->true`, `tile:tile.literal->boolean:<boolean>->false` and `tile:tile.literal->nil:<nil>->nil` are always there to use. The last one stands for **nothing**, which means there is no value at all.

## See Also

`concept:variables`
`concept:data-types`
`concept:nothing`

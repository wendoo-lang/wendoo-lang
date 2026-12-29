```brain noframe when
{
  "tileId": "tile.op->ne",
  "catalog": []
}
```

# Not Equal To

Returns true when the value on its left is different from the value on its right. To test whether there is a value at all, compare it with the `tile:tile.literal->nil:<nil>->nil` tile.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLevel0000000001",
        "tile.op->ne",
        "tile.var->xShown0000000001"
      ],
      "do": [
        "tile.var->xShown0000000001",
        "tile.op->assign",
        "tile.var->xLevel0000000001"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.var->xChanges00000001",
            "tile.op->assign",
            "tile.var->xChanges00000001",
            "tile.op->add",
            "tile.literal->number:<number>->1"
          ],
          "children": [],
          "comment": "Adds 1 to changes."
        }
      ],
      "comment": "When level is different from shown, sets shown to level."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xShown0000000001",
      "varName": "shown",
      "varType": "number:<number>",
      "uniqueId": "xShown0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xChanges00000001",
      "varName": "changes",
      "varType": "number:<number>",
      "uniqueId": "xChanges00000001"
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

- Capital letters and spaces count: `"Yes"` is not equal to `"yes"`.
- When a variable holds **nothing**, which means there is no value at all, comparing it with a number or text returns false, even with not equal to.

## See Also

`tile:tile.op->eq`
`tile:tile.op->not`
`concept:nothing`
`concept:operators`

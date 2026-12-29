```brain noframe when
{
  "tileId": "tile.sensor->on-page-entered",
  "catalog": []
}
```

# This Page Starts

Returns true the first time it is evaluated after its page is entered, and false from then on, until the page is entered again. Use it to set things up, such as a variable's starting value.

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
      "comment": "Each time this page is entered, sets score to 0."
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

## Good to Know

- Starting the brain counts as entering its first page. Restarting a page does not count as entering it.
- In a child rule, that first time may come well after the page is entered: a child rule is evaluated only when its parent fires.

## See Also

`tile:tile.actuator->switch-page`
`tile:tile.shaper->once`
`concept:pages`

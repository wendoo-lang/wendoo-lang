```brain noframe when
{
  "tileId": "tile.sensor->random",
  "catalog": []
}
```

# Random Number

Returns a random number from 0 up to, but not including, 1. It returns a new one each time it is evaluated.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->random",
        "tile.op->lt",
        "tile.literal->number:<number>->0.25[percent]"
      ],
      "do": [
        "tile.var->xHits00000000001",
        "tile.op->assign",
        "tile.var->xHits00000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On about one frame in four, adds 1 to hits."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xHits00000000001",
      "varName": "hits",
      "varType": "number:<number>",
      "uniqueId": "xHits00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.25[percent]",
      "valueType": "number:<number>",
      "value": 0.25,
      "valueLabel": "0.25",
      "displayFormat": "percent"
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

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->PUztoo66YJfI6Mgr",
        "tile.op->assign",
        "tile.sensor->random",
        "tile.op->mul",
        "tile.literal->number:<number>->6"
      ],
      "children": [],
      "comment": "Each time this page is entered, sets roll to a random number from 0 up to, but not including, 6."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->PUztoo66YJfI6Mgr",
      "varName": "roll",
      "varType": "number:<number>",
      "uniqueId": "PUztoo66YJfI6Mgr"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->6",
      "valueType": "number:<number>",
      "value": 6,
      "valueLabel": "6",
      "displayFormat": "default"
    }
  ]
}
```

## Good to Know

- On the **WHEN** side, it returns a new number on every frame, many times a second. Even a small chance comes up often.
- To use the same random number in two places, store it in a variable first.

## See Also

`tile:tile.op->mul`
`tile:tile.op->lt`
`concept:variables`

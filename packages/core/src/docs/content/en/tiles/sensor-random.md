```brain noframe when
{
  "tileId": "tile.sensor->random",
  "catalog": []
}
```

# Random Number

Returns a random number from 0 up to, but not including, 1, a new one each time it is evaluated.

---

Place `tile:tile.sensor->random` wherever a number can go, on either side of a rule.

## Output

A number that is 0 or more and less than 1. It can be 0.

## Parameters

None.

## Behavior

- Each time the tile is evaluated, it returns a new random number. On the **DO** side, that is each time its rule fires; on the **WHEN** side, each time the WHEN side is evaluated.
- Each placed tile returns its own number. Two `tile:tile.sensor->random` tiles in one rule return two separate random numbers, not one number shared between them. To use one random number in two places, assign it to a variable first, and read the variable in both places.
- It keeps no state between evaluations.

## Using It

- **A chance.** `tile:tile.sensor->random` less than 0.25 is true on about one evaluation in four, so a rule with that condition fires on about a quarter of the frames it is evaluated.
- **A range.** Multiply it to get a number in a larger range: `tile:tile.sensor->random` multiplied by 10 returns a number from 0 up to, but not including, 10.

## Examples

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

The number tile `0.25` uses the **Percent** display format, so it shows as `25%`.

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

## See Also

`tile:tile.op->lt`
`tile:tile.op->mul`
`tile:tile.shaper->threshold`
`concept:variables`

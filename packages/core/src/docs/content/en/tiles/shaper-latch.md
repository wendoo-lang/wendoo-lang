```brain noframe when
{
  "tileId": "tile.shaper->latch",
  "catalog": []
}
```

# Latch

Returns true from the first time the condition before it is true, and stays true even after the condition becomes false again.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xStarted00000001",
        "tile.shaper->latch"
      ],
      "do": [
        "tile.var->xTime00000000001",
        "tile.op->assign",
        "tile.var->xTime00000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "From the first time started is true, add 1 to time on every frame, even after started goes back to false."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xStarted00000001",
      "varName": "started",
      "varType": "boolean:<boolean>",
      "uniqueId": "xStarted00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xTime00000000001",
      "varName": "time",
      "varType": "number:<number>",
      "uniqueId": "xTime00000000001"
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

- It resets to false when the brain enters the page from another page. No tile resets it within a page.

## See Also

`tile:tile.shaper->toggle`
`tile:tile.shaper->linger`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Holds: true from the first think the condition before it is true, and on every think after it, whatever the condition does.
- A condition already true on the first think after the page is entered holds at once.
- Entering the page from another page lets go; restart page keeps the hold, and no tile clears it within the page.
- DO reads the condition's value on thinks the condition is true, and nothing on thinks latch holds after it fell.
- After a sensor that reads something only when it finds it, latch holds from the first think the sensor finds it.
- latch then invert is true until the condition is first true. once before latch adds nothing.
- Each placed latch keeps its own hold. It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed.
```

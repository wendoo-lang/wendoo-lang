```brain noframe when
{
  "tileId": "tile.sensor->on-page-entered",
  "catalog": []
}
```

# This Page Starts

Returns true the first time it is evaluated after its page is entered, and false every time after that, until the page is entered again.

---

Place `tile:tile.sensor->on-page-entered` wherever a true/false value can go. Most often it is the whole **WHEN** side of a rule at the top level of the page, where it is evaluated on the first frame after the page is entered, and the rule fires on that frame only. Use such a rule to set things up each time the page starts, such as setting a variable to a starting value.

## Output

True or false.

- True the first time the tile is evaluated after its page is entered.
- False every time after that, until the page is entered again.

## Parameters

None.

## Behavior

- Starting the brain counts as entering its first page.
- Entering a page from another page counts, each time it happens.
- Restarting the page does not count, so after a restart it stays false. That includes `tile:tile.actuator->switch-page` with the active page placed after it, which restarts it.
- Each placed tile keeps its own state, even two on the same page.
- It returns true the first time it is evaluated, which is not always the first frame. In a child rule, it is evaluated only when the parent rule fires; in an ELSE or THEN rule, only when that rule is evaluated; on the **DO** side, only when its rule fires. There it returns true on the first of those times, however many frames after the page was entered.

## Example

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

## See Also

`tile:tile.actuator->switch-page`
`tile:tile.sensor->current-page`
`tile:tile.sensor->sensor.timeout`
`tile:tile.shaper->once`
`concept:pages`

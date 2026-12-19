```brain noframe when
{
  "tileId": "tile.shaper->sustained",
  "catalog": []
}
```

# Sustained

Fires after a condition has stayed true for a while, and keeps firing while it stays true.

---

Place `tile:tile.shaper->sustained` at the end of the **WHEN** side. A number after it sets how many seconds the condition has to stay true; you can leave it out. It watches everything before it as one condition. After that condition has been true for that long without a break, the rule fires on every check until the condition goes false.

- **A break starts it over.** When the condition goes false, the time starts again from the next check where it is true.
- **Arriving at the page from another page starts it over.** Restarting the page with `tile:tile.actuator->restart-page` keeps the time.
- **Each `tile:tile.shaper->sustained` is separate.** Two of them, in two rules or in one, each keep their own time.
- **It only sees the condition when its rule is checked.** In a child rule, it sees nothing while the parent rule does not fire.

The **DO** side reads the value of the condition, as it would without `tile:tile.shaper->sustained`.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xCharged00000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "Once pressed has been true for 2 seconds, charged becomes true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPressed00000001",
      "varName": "pressed",
      "varType": "boolean:<boolean>",
      "uniqueId": "xPressed00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCharged00000001",
      "varName": "charged",
      "varType": "boolean:<boolean>",
      "uniqueId": "xCharged00000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## See Also

`tile:tile.shaper->linger`
`tile:tile.shaper->cooldown`
`tile:tile.shaper->once`
`concept:pages`

```assistant
- Acts on a held level: true on a think the condition before it has been true without a break for the duration or more, else false. With 0 or less, true on every think the condition is.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule), and a break it does not read does not restart it.
- A condition true on the first think after the page is entered starts the time then. Entering the page from another page clears it; restart page keeps it. Each placed sustained keeps its own.
- After a sensor that reads something only when it finds it, it times how long the sensor keeps finding it.
- sustained then once fires once per long enough hold; once then sustained never fires unless the duration is 0 or less.
- To rehearse it, hold the condition true for many thinks: the thinks until its dispatch output turns true are the duration in thinks. Stage and size the run from that count.
```

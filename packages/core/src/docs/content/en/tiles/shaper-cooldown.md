```brain noframe when
{
  "tileId": "tile.shaper->cooldown",
  "catalog": []
}
```

# Cooldown

Lets a condition fire the rule at most once in a while.

---

Place `tile:tile.shaper->cooldown` at the end of the **WHEN** side. A number after it sets how many seconds to wait between firings; you can leave it out. It watches everything before it as one condition. When the condition is true, the rule fires, then stays quiet for that long, even if the condition stays true.

- **A condition that stays true fires again each time the wait is over.**
- **Arriving at the page from another page ends the wait.** Restarting the page with `tile:tile.actuator->restart-page` does not.
- **Each `tile:tile.shaper->cooldown` is separate.** Two of them, in two rules or in one, each keep their own wait.
- **It only sees the condition when its rule is checked.** In a child rule, it sees nothing while the parent rule does not fire.

The **DO** side reads the value of the condition, as it would without `tile:tile.shaper->cooldown`.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xFire00000000001",
        "tile.shaper->cooldown",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xShots0000000001",
        "tile.op->assign",
        "tile.var->xShots0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "While fire is true, add 1 to shots, at most once every 2 seconds."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFire00000000001",
      "varName": "fire",
      "varType": "boolean:<boolean>",
      "uniqueId": "xFire00000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xShots0000000001",
      "varName": "shots",
      "varType": "number:<number>",
      "uniqueId": "xShots0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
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

## See Also

`tile:tile.shaper->once`
`tile:tile.shaper->sustained`
`tile:tile.shaper->linger`
`concept:pages`

```assistant
- Limits a rate: true on a think the condition before it is true unless it was itself true less than the duration ago, else false. A true think it holds back is dropped, not delayed. With 0 or less, true on every think the condition is.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule).
- A condition true on the first think after the page is entered passes. Entering the page from another page forgets the last firing; restart page keeps it. Each placed cooldown keeps its own.
- After a sensor that reads something only when it finds it, it fires only on thinks the sensor finds it, at most once per duration.
- once then cooldown fires on each change to true at least the duration after its last firing.
- To rehearse it, hold the condition true for many thinks: the thinks between two true outputs in its dispatch entries are the duration in thinks.
```

```brain noframe when
{
  "tileId": "tile.shaper->linger",
  "catalog": []
}
```

# Linger

Keeps firing for a while after a condition stops being true.

---

Place `tile:tile.shaper->linger` at the end of the **WHEN** side. A number after it sets how many seconds to keep going; you can leave it out. It watches everything before it as one condition. The rule fires while that condition is true, and keeps firing for that long after it goes false.

- **Each time the condition is true starts the time again.** A condition that keeps coming back keeps the rule firing.
- **Arriving at the page from another page forgets the condition.** Restarting the page with `tile:tile.actuator->restart-page` does not.
- **Each `tile:tile.shaper->linger` is separate.** Two of them, in two rules or in one, each keep their own time.
- **It only sees the condition when its rule is checked.** In a child rule, it sees nothing while the parent rule does not fire.

The **DO** side reads the value of the condition while the condition is true, and nothing in the time after it goes false.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xBumped000000001",
        "tile.shaper->linger",
        "tile.literal->number:<number>->3[time_seconds]"
      ],
      "do": [
        "tile.var->xDizzy0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "While bumped is true, and for 3 seconds after, dizzy is true."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xDizzy0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "Then dizzy goes back to false."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xBumped000000001",
      "varName": "bumped",
      "varType": "boolean:<boolean>",
      "uniqueId": "xBumped000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDizzy0000000001",
      "varName": "dizzy",
      "varType": "boolean:<boolean>",
      "uniqueId": "xDizzy0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3[time_seconds]",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## See Also

`tile:tile.shaper->sustained`
`tile:tile.shaper->cooldown`
`tile:tile.shaper->latch`
`concept:pages`

```assistant
- Stretches a level: true on a think the condition before it is true, and on a false think while less than the duration has passed since the last true think, else false.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule), and the next read counts it all at once.
- A false first think after the page is entered gives false. Entering the page from another page forgets the last true think; restart page keeps it. Each placed linger keeps its own. With 0 or less it is true only on thinks the condition is true.
- DO reads nothing on the thinks linger adds after the condition falls.
- After a sensor that reads something only when it finds it, it keeps firing for the duration after the sensor loses it.
- To rehearse it, stage the condition true, then false, and read its dispatch entries: the thinks its output stays true after the fall are the duration in thinks. Run well past them.
```

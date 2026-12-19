```brain noframe when
{
  "tileId": "tile.shaper->nth",
  "catalog": []
}
```

# Nth

Fires each time a condition has turned true a set number of times.

---

Place `tile:tile.shaper->nth` at the end of the **WHEN** side. A number after it sets how many times to count; you can leave it out. It watches everything before it as one condition and counts the times that condition turns true. When the count reaches the number, the rule fires once and the count starts again from 0.

- **It counts changes to true, not checks.** A condition that stays true counts once. It has to go false and turn true again to count again.
- **It counts right away if the condition is already true.** A condition that holds from the start counts 1 on the first check.
- **With 1, it fires on every change to true.**
- **Arriving at the page from another page starts the count at 0 again.** Restarting the page with `tile:tile.actuator->restart-page` keeps the count.
- **Each `tile:tile.shaper->nth` is separate.** Two of them, in two rules or in one, each keep their own count.
- **It only sees the condition when its rule is checked.** In a child rule, it sees nothing while the parent rule does not fire.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xJumping00000001",
        "tile.shaper->nth",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->xStars0000000001",
        "tile.op->assign",
        "tile.var->xStars0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "On every third jump, add 1 to stars."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xJumping00000001",
      "varName": "jumping",
      "varType": "boolean:<boolean>",
      "uniqueId": "xJumping00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xStars0000000001",
      "varName": "stars",
      "varType": "number:<number>",
      "uniqueId": "xStars0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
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
`tile:tile.shaper->count`
`concept:pages`

```assistant
- Acts on the change: it counts thinks the condition before it turns from false to true, not thinks it is true. On the change that brings the count to n or more it is true for one think and the count goes back to 0; else it is false.
- With n at 1 or below every change to true fires. A fraction is not rounded: nth 2.5 fires on every third change.
- A condition already true on the first think after the page is entered counts 1.
- Entering the page from another page sets the count to 0; restart page keeps it.
- After a sensor that reads something only when it finds it, it counts the times the sensor starts finding it.
- once before or after nth adds nothing. Each placed nth keeps its own count.
- It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
- To rehearse it, stage the condition true and false in turn n times and expect one firing, on the n-th change to true.
```

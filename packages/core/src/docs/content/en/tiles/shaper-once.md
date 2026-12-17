```brain noframe when
{
  "tileId": "tile.shaper->once",
  "catalog": []
}
```

# Once

Turns a condition that stays true into a single firing.

---

Place `tile:tile.shaper->once` at the end of the **WHEN** side. It watches everything before it as one condition, and the rule fires only on the check where that condition turns true. While the condition stays true, the rule stays quiet.

- **It fires right away if the condition is already true.** On the first check, the condition counts as having been false before, so a condition that holds from the start fires on that first check.
- **The condition has to go false before it can fire again.** Only a new change from false to true fires the rule again.
- **Arriving at the page from another page starts it over.** After a switch from another page, it fires again on the first check if the condition holds. Restarting the page with `tile:tile.actuator->restart-page` does not start it over.
- **Each `tile:tile.shaper->once` is separate.** Two of them, in two rules or in one, each keep their own track of the condition.
- **It only sees the condition when its rule is checked.** In a child rule, it sees nothing while the parent rule does not fire.

The **DO** side reads the value of the condition, as it would without `tile:tile.shaper->once`.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xScore0000000001",
        "tile.op->ge",
        "tile.literal->number:<number>->10",
        "tile.shaper->once"
      ],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xLevel0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "When score reaches 10, add 1 to level a single time, though score stays at 10 or more."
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
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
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

`tile:tile.sensor->on-page-entered`
`concept:pages`

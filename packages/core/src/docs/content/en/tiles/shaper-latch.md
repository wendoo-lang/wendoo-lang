```brain noframe when
{
  "tileId": "tile.shaper->latch",
  "catalog": []
}
```

# Latch

Once a condition has been true, keeps firing.

---

Place `tile:tile.shaper->latch` at the end of the **WHEN** side. It watches everything before it as one condition. From the first check where that condition is true, the rule fires on every check, even after the condition goes false again.

- **It fires right away if the condition is already true.** A condition that holds from the start fires on the first check.
- **Arriving at the page from another page lets go.** After a switch from another page, it waits for the condition again. Restarting the page with `tile:tile.actuator->restart-page` does not let go.
- **Each `tile:tile.shaper->latch` is separate.** Two of them, in two rules or in one, each keep their own hold.
- **It only sees the condition when its rule is checked.** In a child rule, it sees nothing while the parent rule does not fire.

The **DO** side reads the value of the condition on the checks where the condition is true, and nothing on the checks where it holds after the condition went false.

## Example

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
      "comment": "From the first time started is true, add 1 to time on every check, even after started goes back to false."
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

## See Also

`tile:tile.shaper->once`
`tile:tile.shaper->invert`
`concept:pages`

```assistant
- Holds: true from the first think the condition before it is true, and on every think after it, whatever the condition does.
- A condition already true on the first think after the page is entered holds at once.
- Entering the page from another page lets go; restart page keeps the hold, and no tile clears it within the page.
- DO reads the condition's value on thinks the condition is true, and nothing on thinks latch holds after it fell.
- After a sensor that reads something only when it finds it, latch holds from the first think the sensor finds it.
- latch then invert is true until the condition is first true. once before latch adds nothing.
- Each placed latch keeps its own hold. It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed.
- To rehearse it, stage the condition false, then true, then false, and expect the rule to fire from the true think to the end of the run.
```

```brain noframe when
{
  "tileId": "tile.shaper->count",
  "catalog": []
}
```

# Count

Counts how many times something has turned true.

---

Place `tile:tile.shaper->count` right after a true/false value, such as a variable or a sensor. It gives a number: how many times that value has turned true. Compare the number, show it, or store it, as you would any number.

To count a whole comparison, put `tile:tile.cf->open-paren` and `tile:tile.cf->close-paren` around it first.

- **It starts at 0.** If the value is already true the first time it is checked, that counts as 1.
- **It counts changes to true, not checks.** A value that stays true counts once. It has to go false and turn true again to count again.
- **Arriving at the page from another page starts it at 0 again.** Restarting the page with `tile:tile.actuator->restart-page` keeps the count.
- **Each `tile:tile.shaper->count` is separate.** Two of them, in two rules or in one, each keep their own count.
- **It only sees the value when it is checked.** On the **DO** side, it is checked only when its rule fires, so a change in between can be missed.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xJumping00000001",
        "tile.shaper->count",
        "tile.op->ge",
        "tile.literal->number:<number>->3"
      ],
      "do": [
        "tile.var->xTired0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "After three jumps, tired becomes true. A long jump counts once."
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
      "tileId": "tile.var->xTired0000000001",
      "varName": "tired",
      "varType": "boolean:<boolean>",
      "uniqueId": "xTired0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.shaper->once`
`concept:pages`

```assistant
- Counts changes to true, not thinks: it adds 1 each time the value before it turns from false to true. A value that stays true adds nothing more.
- A value already true on the first think after the page is entered counts 1.
- Entering the page from another page sets it back to 0; restart page keeps the count, and no tile clears it within the page.
- A comparison such as count greater than or equal to 3 stays true from then on, so its rule fires on every later think. Put once after the comparison to act a single time.
- After a sensor that reads something only when it finds it, it counts the times the sensor starts finding it.
- It sees the value only on thinks it is read: on a DO side only when its rule fires; on a WHEN side in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
- To rehearse it, stage the value true and false in turn and expect the count to rise once per change to true.
```

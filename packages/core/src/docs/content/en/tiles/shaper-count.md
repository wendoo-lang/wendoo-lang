```brain noframe when
{
  "tileId": "tile.shaper->count",
  "catalog": []
}
```

# Count

Counts how many times something has turned true.

---

Place `tile:tile.shaper->count` right after a yes-or-no value, such as a variable or a sensor. It gives a number: how many times that value has turned true. Compare the number, show it, or store it, as you would any number.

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
      "comment": "After three jumps, tired becomes yes. A long jump counts once."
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

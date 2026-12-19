```brain noframe when
{
  "tileId": "tile.shaper->count",
  "catalog": []
}
```

# Count

Returns the number of times its input has turned from false to true.

---

Place `tile:tile.shaper->count` directly after a true/false value, such as a variable or a sensor. It can stand on the **WHEN** side or the **DO** side. To count a whole comparison, put `tile:tile.cf->open-paren` and `tile:tile.cf->close-paren` around the comparison first.

## Input

A true/false value. A value of another type is treated as true or false: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. Directly after a sensor that returns a value only when it finds something, the input is true whenever the sensor finds something, even a 0, and false when it finds nothing.

## Output

A whole number, 0 or more.

- It starts at 0.
- It goes up by 1 on each frame where the input is true and was false on the frame before.
- It does not go up while the input stays true. The input has to become false and turn true again to count again.
- It never returns nothing, even when the input is nothing.

Use the number as you would any number: compare it, show it, or store it. At the end of the **WHEN** side, the rule fires on every frame where the count is not 0.

## Parameters

None.

## Behavior

- If the input is already true on the first frame after the brain starts or the page is entered, that counts as a change to true, and the count is 1.
- Entering the page from another page resets the count to 0. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not. No tile sets the count back to 0 within a page.
- Each `tile:tile.shaper->count` tile keeps its own count, even two in the same rule.
- It evaluates its input only on frames where it runs. On the **DO** side, that is only when its rule fires. On the WHEN side of a child rule, it is only when the parent rule fires, and in an ELSE or THEN rule, only when that rule is evaluated. A change to true and back that happens between two evaluations is not counted.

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
`concept:shapers`
`concept:combining-shapers`

```assistant
- Counts changes to true, not thinks: it adds 1 each time the value before it turns from false to true. A value that stays true adds nothing more.
- A value already true on the first think after the page is entered counts 1.
- Entering the page from another page sets it back to 0; restart page keeps the count, and no tile clears it within the page.
- A comparison such as count greater than or equal to 3 stays true from then on, so its rule fires on every later think. Put once after the comparison to act a single time.
- After a sensor that reads something only when it finds it, it counts the times the sensor starts finding it.
- It sees the value only on thinks it is read: on a DO side only when its rule fires; on a WHEN side in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
- To rehearse it, stage the value true and false in turn and expect the count to rise once per change to true.
```

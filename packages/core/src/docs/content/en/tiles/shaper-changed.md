```brain noframe when
{
  "tileId": "tile.shaper->changed",
  "catalog": []
}
```

# Changed

True when a value has just changed.

---

Place `tile:tile.shaper->changed` right after a value, such as a variable or a sensor. It is true on a check where the value differs from the check before, and false while the value stays the same.

It works with numbers, true/false values, text, and named choices such as a mood. Other kinds of value work too, as long as they can be converted to a number, a true/false value or text.

- **It is true once per change.** A value that changes and then holds steady gives one true, then false until it changes again.
- **The first check is always false.** There is nothing yet to compare with.
- **Add `tile:tile.parameter->by` and a number to ignore small changes.** `tile:tile.shaper->changed` is then true only once the number has moved at least that much, up or down, since the last time it was true. It measures from that point afterwards, so a slow drift is true once per step. `tile:tile.parameter->by` has an effect only when the value is a number.
- **Entering the page from another page starts it over.** Restarting the page with `tile:tile.actuator->restart-page` does not.
- **Each `tile:tile.shaper->changed` keeps its own memory.** Two of them track their values separately.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xDoor00000000001",
        "tile.shaper->changed"
      ],
      "do": [
        "tile.var->xKnocks000000001",
        "tile.op->assign",
        "tile.var->xKnocks000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Add 1 to knocks each time the door opens and each time it closes."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->changed",
        "tile.parameter->by",
        "tile.literal->number:<number>->10"
      ],
      "do": [
        "tile.var->xSteps0000000001",
        "tile.op->assign",
        "tile.var->xSteps0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Add 1 to steps for every 10 that noise moves, up or down."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDoor00000000001",
      "varName": "door",
      "varType": "boolean:<boolean>",
      "uniqueId": "xDoor00000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xKnocks000000001",
      "varName": "knocks",
      "varType": "number:<number>",
      "uniqueId": "xKnocks000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xSteps0000000001",
      "varName": "steps",
      "varType": "number:<number>",
      "uniqueId": "xSteps0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.shaper->threshold`
`tile:tile.shaper->once`
`tile:tile.parameter->by`

```assistant
- Acts on a change: true on a think where its value differs from the think before, false while it stays the same. Reads a number, a Boolean, a string or an enum value, compared exactly; another kind is read where it converts to a number, a Boolean or a string; not-a-number is the same as not-a-number.
- The first think after a reset gives false and keeps its value. Entering the page from another resets it; restart page keeps it.
- With by and a number: true once the number has moved at least the amount, up or down, from the value it was last true at (at first, the first value), which then becomes the new reference point. An amount of 0 or less gives true on any change. By after a value that is not a number is ignored: the comparison is exact.
- After a sensor that reads a value only when it finds something: on a think it finds nothing, changed is not run, gives nothing and keeps its value; the rule does not fire.
- To rehearse it, stage one value, the same value, then another: expect false, false, then true.
```

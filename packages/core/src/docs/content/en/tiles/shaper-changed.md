```brain noframe when
{
  "tileId": "tile.shaper->changed",
  "catalog": []
}
```

# Changed

Returns true on a frame where the value before it is different from the frame before. It works with numbers, text, and true or false.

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
      "comment": "Add 1 to steps each time noise has moved by 10 or more, up or down."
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

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| `tile:tile.parameter->by` | `Number` | The smallest change of a number that counts. Optional. Without it, any change counts. |

## Good to Know

- With `tile:tile.parameter->by`, slow movement adds up. The change is measured from the number at the last time the result was true, not from the frame before.
- On the first frame after the page is entered, the result is false, because there is nothing to compare with yet.

## See Also

`tile:tile.shaper->once`
`tile:tile.shaper->threshold`
`concept:shapers`

```assistant
- Acts on a change: true on a think where its value differs from the think before, false while it stays the same. Reads a number, a Boolean, a string or an enum value, compared exactly; another kind is read where it converts to a number, a Boolean or a string; not-a-number is the same as not-a-number.
- The first think after a reset returns false and keeps its value. Entering the page from another resets it; restart page keeps it.
- With by and a number: true once the number has moved at least the amount, up or down, from the value it was last true at (at first, the first value), which then becomes the new reference. An amount of 0 or less returns true on any change. By after a value that is not a number is ignored: the comparison is exact.
- After a sensor that reads a value only when it finds something: on a think it finds nothing, changed is not run, returns nothing and keeps its value; the rule does not fire.
```

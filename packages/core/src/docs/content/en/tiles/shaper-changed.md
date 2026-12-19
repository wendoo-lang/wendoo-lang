```brain noframe when
{
  "tileId": "tile.shaper->changed",
  "catalog": []
}
```

# Changed

Returns true on a frame where its input is different from the frame before, and false otherwise.

---

Place `tile:tile.shaper->changed` directly after a value, such as a variable or a sensor. It can stand on the **WHEN** side or the **DO** side.

## Input

A number, a true/false value, text, or an enum value (one of a fixed set of options). A value of another type is converted to a number, a true/false value or text where it can be. Otherwise the editor reports a problem.

If the input is nothing on a frame, `tile:tile.shaper->changed` does not run on that frame. It returns nothing and keeps its state, so the next frame compares with the last value it evaluated. A WHEN side that ends with it does not fire on that frame. `concept:nothing` has the details.

## Output

True or false.

Without `tile:tile.parameter->by`:

- False on the first frame after the brain starts or the page is entered. There is nothing yet to compare with.
- After that, true on a frame where the input is different from the input on the frame before, and false where it is the same.
- Values are compared exactly: text that differs only in capital letters is different.

With `tile:tile.parameter->by` and a number input:

- The first frame after the brain starts or the page is entered returns false, and its number becomes the reference.
- True on a frame where the number is at least the `by` amount away from the reference, up or down. That number becomes the new reference.
- False on every other frame. The reference stays where it is.

Because the reference moves only when the output is true, slow movement adds up: a number that drifts steadily returns true once each time it has moved the amount.

At the end of the **WHEN** side, the rule fires only on the frames where the output is true.

## Parameters

| Parameter                  | Type     | Description                                                                                                                       |
| -------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.parameter->by` | `Number` | The smallest change that counts, in the unit of the input. Optional. No default: without it, any change from the frame before counts. |

- With 0 or a negative number, any change from the reference counts.
- It applies only when the input is a number; with any other input, it is ignored.
- It is evaluated every frame, so it can be a variable.

## Behavior

- Entering the page from another page resets it, so the next frame is a first frame and returns false. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not reset it.
- Each `tile:tile.shaper->changed` tile keeps its own state, even two that use the same value.
- It evaluates its input only on frames where it runs, and compares with the input from the last frame it ran. On the **DO** side, that is only when its rule fires.
- If the `by` amount is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame and returns nothing.
- When it ends the WHEN side, the **DO** side receives its output.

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
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on a change: true on a think where its value differs from the think before, false while it stays the same. Reads a number, a Boolean, a string or an enum value, compared exactly; another kind is read where it converts to a number, a Boolean or a string; not-a-number is the same as not-a-number.
- The first think after a reset returns false and keeps its value. Entering the page from another resets it; restart page keeps it.
- With by and a number: true once the number has moved at least the amount, up or down, from the value it was last true at (at first, the first value), which then becomes the new reference. An amount of 0 or less returns true on any change. By after a value that is not a number is ignored: the comparison is exact.
- After a sensor that reads a value only when it finds something: on a think it finds nothing, changed is not run, returns nothing and keeps its value; the rule does not fire.
- To rehearse it, stage one value, the same value, then another: expect false, false, then true.
```

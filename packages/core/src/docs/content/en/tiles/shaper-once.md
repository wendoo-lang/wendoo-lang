```brain noframe when
{
  "tileId": "tile.shaper->once",
  "catalog": []
}
```

# Once

Returns true on the frame where the condition before it turns from false to true, and false on every other frame.

---

Place `tile:tile.shaper->once` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0.

## Output

True or false.

- True on a frame where the condition is true and was false on the frame before.
- False on every other frame, including every later frame while the condition stays true.

The rule fires only on the frames where the output is true. The condition has to become false before the rule can fire again.

## Parameters

None.

## Behavior

- On the first frame after the brain starts or the page is entered, the condition counts as having been false before. A condition that is already true then makes the output true, and the rule fires.
- Entering the page from another page resets it. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not.
- Each `tile:tile.shaper->once` tile keeps its own state, even two in the same rule.
- It evaluates the condition only on frames where its WHEN side is evaluated. In a child rule, that is only when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated. A change to true and back that happens between two evaluations is missed.
- The **DO** side receives the value of the condition, the same as it would without `tile:tile.shaper->once`.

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
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on the change, not the level: true for one think each time the condition before it turns from false to true, false on every other think.
- A condition already true on the first think after the page is entered counts as turning true.
- The condition has to go false before once can be true again.
- After a sensor that reads something only when it finds it, once is true on the think the sensor starts finding it.
- Each placed once keeps its own memory of the condition. Entering the page from another page clears it; restart page keeps it.
- It sees the condition only on thinks its WHEN side is read: in a child rule only when the parent rule fires, in an otherwise or then rule only when that rule is armed. A change in between is missed.
- To rehearse it, stage the condition true, then false, then true again, and expect two firings. A condition held true for the whole run fires once, which is correct, not a fault.
```

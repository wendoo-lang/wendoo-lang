```brain noframe when
{
  "tileId": "tile.shaper->nth",
  "catalog": []
}
```

# Nth

Returns true each time the condition before it has turned from false to true a set number of times, and false on every other frame.

---

Place `tile:tile.shaper->nth` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates. The number of times goes directly after it.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0.

## Output

True or false.

- It counts the frames where the condition is true and was false on the frame before. A condition that stays true counts once.
- On the change to true that brings the count to the number, the output is true and the count starts again from 0.
- On every other frame, the output is false.

With 3, the rule fires on the 3rd, 6th, 9th and every later third change to true.

## Parameters

| Parameter   | Type     | Description                                                                                                        |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| (anonymous) | `Number` | How many changes to true it takes to fire once. Optional. Default: `2`, so the rule fires on every second change. |

- With 1, 0 or a negative number, the rule fires on every change to true.
- A fraction is not rounded: the rule fires when the count reaches or passes the number, so 2.5 fires on every third change.
- The number is evaluated every frame, so it can be a variable.

## Behavior

- A condition that is already true on the first frame after the brain starts or the page is entered counts as the first change to true.
- Entering the page from another page resets the count to 0. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not.
- Each `tile:tile.shaper->nth` tile keeps its own count, even two in the same rule.
- It evaluates the condition only on frames where its WHEN side is evaluated. In a child rule, that is only when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated. A change to true and back that happens between two evaluations is not counted.
- If the number of times is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame: the output is false and the count is unchanged.
- The **DO** side receives the value of the condition, the same as it would without `tile:tile.shaper->nth`.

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
`concept:shapers`
`concept:combining-shapers`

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

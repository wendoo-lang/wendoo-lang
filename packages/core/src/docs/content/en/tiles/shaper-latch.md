```brain noframe when
{
  "tileId": "tile.shaper->latch",
  "catalog": []
}
```

# Latch

Returns true from the first frame where the condition before it is true, and on every frame after that until it resets.

---

Place `tile:tile.shaper->latch` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0.

## Output

True or false.

- False until the condition is true for the first time.
- True from that frame on, whatever the condition does.

The rule fires on every frame from the first true condition on, even after the condition becomes false again.

## Parameters

None.

## Behavior

- A condition that is already true on the first frame after the brain starts or the page is entered makes the output true at once.
- Entering the page from another page resets it to false. It is then true again only from a frame where the condition is true. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not reset it, and no tile resets it within a page.
- Each `tile:tile.shaper->latch` tile keeps its own state, even two in the same rule.
- It evaluates the condition only on frames where its WHEN side is evaluated. In a child rule, that is only when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated. A condition that is true only between two evaluations is never caught.
- The **DO** side receives the value of the condition on frames where the condition is true, and nothing on frames where it is false.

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
      "comment": "From the first time started is true, add 1 to time on every frame, even after started goes back to false."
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
`concept:shapers`
`concept:combining-shapers`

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

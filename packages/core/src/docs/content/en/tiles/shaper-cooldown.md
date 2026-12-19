```brain noframe when
{
  "tileId": "tile.shaper->cooldown",
  "catalog": []
}
```

# Cooldown

Returns true when the condition before it is true, at most once in a set time.

---

Place `tile:tile.shaper->cooldown` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates. The duration goes directly after it.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0.

## Output

True or false.

- True on a frame where the condition is true and the duration has passed since the output was last true, or the output has not been true since the last reset.
- False on every other frame.

A condition that stays true makes the output true on one frame, then on one frame each time the duration has passed. A true condition during the wait is dropped, not saved for later, and does not start the wait over.

## Parameters

| Parameter   | Type     | Description                                                          |
| ----------- | -------- | -------------------------------------------------------------------- |
| (anonymous) | `Number` | The wait after each true output, in seconds. Optional. Default: `1`. |

- With 0 or a negative number, the output is true on every frame where the condition is true.
- The duration is evaluated every frame, so it can be a variable.

## Behavior

- Timing uses elapsed time, not the number of frames.
- It evaluates the condition only on frames where its WHEN side is evaluated. In a child rule, that is only when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated. Time keeps passing between two evaluations.
- A condition that is already true on the first frame after the brain starts or the page is entered makes the output true.
- Entering the page from another page resets it, which ends the wait. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not.
- Each `tile:tile.shaper->cooldown` tile keeps its own time, even two in the same rule.
- If the duration is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame: the output is false and the wait is unchanged.
- The **DO** side receives the value of the condition, the same as it would without `tile:tile.shaper->cooldown`.
- With `tile:tile.shaper->once` before it, the rule fires on each change to true that comes at least the duration after the last firing.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xFire00000000001",
        "tile.shaper->cooldown",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xShots0000000001",
        "tile.op->assign",
        "tile.var->xShots0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "While fire is true, add 1 to shots, at most once every 2 seconds."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFire00000000001",
      "varName": "fire",
      "varType": "boolean:<boolean>",
      "uniqueId": "xFire00000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xShots0000000001",
      "varName": "shots",
      "varType": "number:<number>",
      "uniqueId": "xShots0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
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
`tile:tile.shaper->sustained`
`tile:tile.shaper->linger`
`concept:pages`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Limits a rate: true on a think the condition before it is true unless it was itself true less than the duration ago, else false. A true think it holds back is dropped, not delayed. With 0 or less, true on every think the condition is.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule).
- A condition true on the first think after the page is entered passes. Entering the page from another page forgets the last firing; restart page keeps it. Each placed cooldown keeps its own.
- After a sensor that reads something only when it finds it, it fires only on thinks the sensor finds it, at most once per duration.
- once then cooldown fires on each change to true at least the duration after its last firing.
- To rehearse it, hold the condition true for many thinks: the thinks between two true outputs in its dispatch entries are the duration in thinks.
```

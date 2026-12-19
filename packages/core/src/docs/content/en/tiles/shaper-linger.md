```brain noframe when
{
  "tileId": "tile.shaper->linger",
  "catalog": []
}
```

# Linger

Returns true while the condition before it is true, and for a set time after it becomes false.

---

Place `tile:tile.shaper->linger` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates. The duration goes directly after it.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0.

## Output

True or false.

- True on every frame where the condition is true.
- After the condition becomes false, true until the duration has passed since the last frame where the condition was true, then false.
- Each frame where the condition is true starts the time over, so a condition that keeps coming back keeps the output true.

The rule fires on every frame while the output is true.

## Parameters

| Parameter   | Type     | Description                                                                                                  |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| (anonymous) | `Number` | How long the output stays true after the condition becomes false, in seconds. Optional. Default: `1`. |

- With 0 or a negative number, the output is true only on frames where the condition is true.
- The duration is evaluated every frame, so it can be a variable.

## Behavior

- Timing uses elapsed time, not the number of frames.
- It evaluates the condition only on frames where its WHEN side is evaluated. In a child rule, that is only when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated. Time keeps passing between two evaluations.
- A condition that is false on the first frame after the brain starts or the page is entered makes the output false.
- Entering the page from another page resets it, so the time since the condition was last true is forgotten. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not reset it.
- Each `tile:tile.shaper->linger` tile keeps its own time, even two in the same rule.
- If the duration is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame: the output is false and the time is unchanged.
- The **DO** side receives the value of the condition while the condition is true, and nothing during the extra time after it becomes false.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xBumped000000001",
        "tile.shaper->linger",
        "tile.literal->number:<number>->3[time_seconds]"
      ],
      "do": [
        "tile.var->xDizzy0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "While bumped is true, and for 3 seconds after, dizzy is true."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.var->xDizzy0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->false"
      ],
      "children": [],
      "comment": "Then dizzy goes back to false."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xBumped000000001",
      "varName": "bumped",
      "varType": "boolean:<boolean>",
      "uniqueId": "xBumped000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDizzy0000000001",
      "varName": "dizzy",
      "varType": "boolean:<boolean>",
      "uniqueId": "xDizzy0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3[time_seconds]",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## See Also

`tile:tile.shaper->sustained`
`tile:tile.shaper->cooldown`
`tile:tile.shaper->latch`
`concept:pages`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Stretches a level: true on a think the condition before it is true, and on a false think while less than the duration has passed since the last true think, else false.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule), and the next read counts it all at once.
- A false first think after the page is entered returns false. Entering the page from another page forgets the last true think; restart page keeps it. Each placed linger keeps its own. With 0 or less it is true only on thinks the condition is true.
- DO reads nothing on the thinks linger adds after the condition falls.
- After a sensor that reads something only when it finds it, it keeps firing for the duration after the sensor loses it.
- To rehearse it, stage the condition true, then false, and read its dispatch entries: the thinks its output stays true after the fall are the duration in thinks. Run well past them.
```

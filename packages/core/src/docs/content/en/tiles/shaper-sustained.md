```brain noframe when
{
  "tileId": "tile.shaper->sustained",
  "catalog": []
}
```

# Sustained

Returns true once the condition before it has stayed true for a set time without a break, and stays true until the condition becomes false.

---

Place `tile:tile.shaper->sustained` at the end of the **WHEN** side. Everything before it on the WHEN side is the condition it evaluates. The duration goes directly after it.

## Input

The condition before it, treated as true or false. A value that is not a true/false value counts the way any WHEN side counts it: the number 0 counts as false, empty text counts as false, and so does **nothing**, which means there is no value at all. When the condition is a single sensor that returns a value only when it finds something, the condition is true whenever the sensor finds something, even a 0.

## Output

True or false.

- False on every frame where the condition is false. A frame where the condition is false starts the time over.
- When the condition becomes true, the time starts on that frame.
- True on each frame where the condition has been true for the duration or longer.

The rule fires on every frame from that point until the condition becomes false. A condition that is true on a single frame never makes the output true, unless the duration is 0 or less.

## Parameters

| Parameter   | Type     | Description                                                                 |
| ----------- | -------- | --------------------------------------------------------------------------- |
| (anonymous) | `Number` | How long the condition must stay true, in seconds. Optional. Default: `1`. |

- With 0 or a negative number, the output is true on every frame where the condition is true.
- The duration is evaluated every frame, so it can be a variable.

## Behavior

- Timing uses elapsed time, not the number of frames.
- It evaluates the condition only on frames where its WHEN side is evaluated. In a child rule, that is only when the parent rule fires. In an ELSE or THEN rule, it is only when that rule is evaluated. Time keeps passing between two evaluations, and a break that happens between two evaluations does not start the time over.
- A condition that is already true on the first frame after the brain starts or the page is entered starts the time on that frame.
- Entering the page from another page resets it. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not.
- Each `tile:tile.shaper->sustained` tile keeps its own time, even two in the same rule.
- If the duration is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame: the output is false and the time is unchanged.
- The **DO** side receives the value of the condition, the same as it would without `tile:tile.shaper->sustained`.
- To fire a single time once the condition has been true long enough, put `tile:tile.shaper->once` after it. With `tile:tile.shaper->once` before it instead, it never fires unless the duration is 0 or less.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xPressed00000001",
        "tile.shaper->sustained",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xCharged00000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "Once pressed has been true for 2 seconds, charged becomes true."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPressed00000001",
      "varName": "pressed",
      "varType": "boolean:<boolean>",
      "uniqueId": "xPressed00000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCharged00000001",
      "varName": "charged",
      "varType": "boolean:<boolean>",
      "uniqueId": "xCharged00000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->2[time_seconds]",
      "valueType": "number:<number>",
      "value": 2,
      "valueLabel": "2",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## See Also

`tile:tile.shaper->linger`
`tile:tile.shaper->cooldown`
`tile:tile.shaper->once`
`concept:pages`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Acts on a held level: true on a think the condition before it has been true without a break for the duration or more, else false. With 0 or less, true on every think the condition is.
- It runs on the clock, not on a count of thinks: time passes while its WHEN side goes unread (a child rule whose parent is quiet, an unarmed otherwise or then rule), and a break it does not read does not restart it.
- A condition true on the first think after the page is entered starts the time then. Entering the page from another page clears it; restart page keeps it. Each placed sustained keeps its own.
- After a sensor that reads something only when it finds it, it times how long the sensor keeps finding it.
- sustained then once fires once per long enough hold; once then sustained never fires unless the duration is 0 or less.
- To rehearse it, hold the condition true for many thinks: the thinks until its dispatch output turns true are the duration in thinks. Stage and size the run from that count.
```

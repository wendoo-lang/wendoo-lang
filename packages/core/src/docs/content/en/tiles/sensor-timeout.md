```brain noframe when
{
  "tileId": "tile.sensor->sensor.timeout",
  "catalog": []
}
```

# Timer

Returns true on a single frame each time a set number of seconds has passed, counting only while it is evaluated on every frame, and false on every other frame.

---

Place `tile:tile.sensor->sensor.timeout` wherever a true/false value can go, with the duration directly after it. Most often it is the whole **WHEN** side of a rule at the top level of the page, so that it is evaluated on every frame and the rule fires once every so many seconds.

## Output

True or false.

- The first time it is evaluated, it starts its time, and returns false.
- It returns true on the first frame at or after the moment the duration has passed, and starts its time again from that frame.
- It returns false on every other frame.

The time between two frames where it returns true is the duration or a little more: the timer returns true on the first frame at or after the moment the duration has passed, which is usually a little after that moment, and starts its next wait from that frame. The timer counts elapsed time, not frames.

## Parameters

| Parameter   | Type     | Description                                                        |
| ----------- | -------- | ------------------------------------------------------------------ |
| (anonymous) | `Number` | The time between two frames where it returns true, in seconds. Optional. Default: `1`. |

- With 0 or a negative number, it returns true on every frame it is evaluated, the first included.
- The duration is evaluated every time the timer is, so it can be a variable. A new duration takes effect the next time the timer starts its time.
- A number tile with the **Time (s)** display format shows the duration in seconds, such as `5s`.

## Behavior

- **It counts only while it is evaluated on every frame.** If a frame passes without the timer being evaluated, the next time it is evaluated it starts its time over, and returns false. That happens when the timer is in a child rule whose parent does not fire on every frame, in an ELSE or THEN rule, to the right of `tile:tile.op->and` or `tile:tile.op->or`, on the **DO** side of a rule that does not fire on every frame, or in a rule that is busy with an action that takes time.
- Entering the page from another page starts its time over, from the first frame it is evaluated. Restarting the page does not, but the rules below the restarting rule are not evaluated on that frame, so a timer among them starts its time over.
- If the duration is a value that is **nothing** on a frame, which means there is no value at all, such as a variable holding nothing, the timer does not run on that frame, and a WHEN side made of it does not fire. Since a frame has passed without the timer running, the next time it runs it starts its time over. Placing `tile:tile.literal->nil:<nil>->nil` as the duration counts the same as leaving it out, so the duration is 1 second.
- Each placed timer keeps its own time, even two in the same rule.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "do": [
        "tile.var->xCount0000000001",
        "tile.op->assign",
        "tile.var->xCount0000000001",
        "tile.op->add",
        "tile.literal->number:<number>->1"
      ],
      "children": [],
      "comment": "Every 2 seconds, adds 1 to count."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xCount0000000001",
      "varName": "count",
      "varType": "number:<number>",
      "uniqueId": "xCount0000000001"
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

`tile:tile.sensor->on-page-entered`
`tile:tile.actuator->switch-page`
`tile:tile.shaper->sustained`
`tile:tile.shaper->cooldown`
`concept:pages`
`concept:rule-evaluation`

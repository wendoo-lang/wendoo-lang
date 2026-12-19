```brain noframe when
{
  "tileId": "tile.shaper->smoothed",
  "catalog": []
}
```

# Smoothed

Returns a number that moves toward its input at a steady rate over a set time, instead of jumping when the input jumps.

---

Place `tile:tile.shaper->smoothed` directly after a number, such as a variable or a sensor. It can stand on the **WHEN** side or the **DO** side. The duration goes directly after it.

Use it to steady a noisy reading, so that a comparison after it does not turn on and off with every brief change, or to ease a change, so that a light fades or an actor speeds up instead of switching at once.

## Input

A number. A value of another type is converted to a number where it can be: true becomes 1, false becomes 0, and text such as `"42"` becomes the number it spells. Otherwise the editor reports a problem.

If the input is nothing on a frame, `tile:tile.shaper->smoothed` does not run on that frame. It returns nothing and keeps its state, and a WHEN side that ends with it does not fire. The time keeps running, so on the next frame where it runs, the output is the value it has moved to by then. `concept:nothing` has the details.

## Output

A number.

- On the first frame after the brain starts or the page is entered, the output is the input.
- When the input changes, the output moves from its current value toward the new input at a constant rate, and equals the input exactly one duration after the change.
- If the input changes again before the output reaches it, the output starts moving from its current value toward the newest input, and again takes one full duration.
- Once the output has reached the input, it equals the input until the input changes.

A longer duration makes the output change more slowly and steadily. An input that changes on every frame moves the output only part of the way on each frame, so a brief change barely moves it.

## Parameters

| Parameter   | Type     | Description                                                                   |
| ----------- | -------- | ----------------------------------------------------------------------------- |
| (anonymous) | `Number` | How long the output takes to reach a new input, in seconds. Optional. Default: `0.5`. |

- With 0 or a negative number, the output always equals the input.
- The duration is evaluated every frame, so it can be a variable.

## Behavior

- Timing uses elapsed time, not the number of frames. Between two frames where it runs, the output moves by the whole time that has passed, even when its rule was not evaluated or did not fire in between.
- Entering the page from another page resets it, so the next frame returns the input as it is. Restarting the page (`tile:tile.actuator->switch-page` with `tile:tile.sensor->current-page`) does not reset it.
- Each `tile:tile.shaper->smoothed` tile keeps its own state, even two that use the same number.
- If the duration is a value that is nothing on a frame, such as a variable holding nothing, it does not run on that frame and returns nothing.
- At the end of the **WHEN** side, the rule fires on every frame where the output is not 0. When the number before it is a single sensor that returns a value only when it finds something, the rule fires whenever the sensor finds something, even when the output is 0.
- When it ends the WHEN side, the **DO** side receives its output.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xLight0000000001",
        "tile.shaper->smoothed",
        "tile.literal->number:<number>->2[time_seconds]"
      ],
      "children": [],
      "comment": "Level follows light, taking 2 seconds to catch up with each change."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xNoise0000000001",
        "tile.shaper->smoothed",
        "tile.op->gt",
        "tile.literal->number:<number>->50"
      ],
      "do": [
        "tile.var->xAlarm0000000001",
        "tile.op->assign",
        "tile.literal->boolean:<boolean>->true"
      ],
      "children": [],
      "comment": "Turn the alarm on when noise stays loud, not for one loud moment."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLight0000000001",
      "varName": "light",
      "varType": "number:<number>",
      "uniqueId": "xLight0000000001"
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
      "tileId": "tile.var->xAlarm0000000001",
      "varName": "alarm",
      "varType": "boolean:<boolean>",
      "uniqueId": "xAlarm0000000001"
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
      "tileId": "tile.literal->number:<number>->50",
      "valueType": "number:<number>",
      "value": 50,
      "valueLabel": "50",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.shaper->changed`
`tile:tile.shaper->threshold`
`tile:tile.shaper->ramp`
`concept:shapers`
`concept:combining-shapers`

```assistant
- Returns a level: a number that moves in a straight line from its last output to its input and equals the input exactly one duration after the input last changed; a change on the way starts a new line from where the output stands. An input that changes on every think moves the output each think by the share of the duration the think took, which damps noise. With 0 or less it passes the input through.
- It runs on the clock, not on a count of thinks: a gap between reads counts whole, as on a DO side whose rule was quiet.
- The first think after a reset returns the input. Entering the page from another page resets it; restart page keeps it. Each placed smoothed keeps its own.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, smoothed is not run, returns nothing, and the rule does not fire.
- To rehearse it, stage one value, then a step to another held for many thinks: its dispatch output reaches the new value after the duration in thinks.
```

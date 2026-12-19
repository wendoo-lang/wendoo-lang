```brain noframe when
{
  "tileId": "tile.sensor->sensor.timeout",
  "catalog": []
}
```

# Timer

Fires at the specified time interval.

---

Place `tile:tile.sensor->sensor.timeout` on the **WHEN** side of the rule to create time-based behavior.
Set the time interval by providing an anonymous numeric parameter. Value is in seconds.
Without it, the timer fires every 1 second.

The timer counts only while it is checked on every frame.
If a frame passes without the timer being checked, it starts counting from zero again.
That can happen, for example, when the timer comes after `tile:tile.op->and`, or sits in a child rule.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->5[time_seconds]"
      ],
      "do": [
        "tile.actuator->switch-page",
        "tile.page->VaDrD7HLljXhpwy7"
      ],
      "children": [],
      "comment": "After five seconds, switch to the \"Regenerate\" page."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->5[time_seconds]",
      "valueType": "number:<number>",
      "value": 5,
      "valueLabel": "5",
      "displayFormat": "time_seconds"
    },
    {
      "version": 2,
      "kind": "page",
      "tileId": "tile.page->VaDrD7HLljXhpwy7",
      "pageId": "VaDrD7HLljXhpwy7",
      "label": "Regenerate"
    }
  ]
}
```

## Modifiers & Parameters

| Parameter   | Type     | Description                    |
| ----------- | -------- | ------------------------------ |
| (anonymous) | `Number` | The time interval, in seconds. Default: `1`. |

## See Also

`tile:tile.sensor->on-page-entered`
`tile:tile.actuator->switch-page`

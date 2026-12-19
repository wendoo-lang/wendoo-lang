```brain noframe do
{
  "tileId": "tile.parameter->parameter.duration",
  "catalog": []
}
```

# Duration

Sets how long the speech bubble of `say` shows, in seconds.

---

Place `tile:tile.parameter->parameter.duration` after `tile:tile.actuator->actuator.say`, followed by a number. No other tile takes it. On its own, with no number after it, the editor reports it as a problem.

The number is a number of seconds of simulation time. It is optional and defaults to 5 seconds. At a **Time Scale** of 1.0x a second of simulation time is one second; at 2.0x it passes in half a second, and while the simulation is paused it does not pass at all.

A number tile with the **Time (s)** display format shows the duration in seconds, such as `2s`. The number can also be a variable or any other value that returns a number. If it is a value that is **nothing**, which means there is no value at all, such as a variable holding nothing, `tile:tile.actuator->actuator.say` does not act on that frame.

When `tile:tile.actuator->actuator.say` fires with the same text the bubble already shows, the bubble starts its time over with the duration of that say, so the newest duration counts.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.say",
        "tile.literal->string:<string>->Ouch!",
        "tile.parameter->parameter.duration",
        "tile.literal->number:<number>->1[time_seconds]"
      ],
      "children": [],
      "comment": "When the actor starts touching another actor, shows Ouch! for 1 second."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Ouch!",
      "valueType": "string:<string>",
      "value": "Ouch!",
      "valueLabel": "Ouch!",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1[time_seconds]",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.say`

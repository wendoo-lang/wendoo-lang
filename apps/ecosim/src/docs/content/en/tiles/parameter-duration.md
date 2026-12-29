```brain noframe do
{
  "tileId": "tile.parameter->parameter.duration",
  "catalog": []
}
```

# Duration

Sets how long the speech bubble of `say` shows, in seconds. Optional, defaults to 5.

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

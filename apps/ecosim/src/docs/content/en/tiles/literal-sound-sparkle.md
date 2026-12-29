```brain noframe
{ "tile": "${tileId}" }
```

# Sparkle

A bright, magical sound, for drawing attention to something special. It suits plants well.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->4[time_seconds]"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->sparkle"
      ],
      "children": [],
      "comment": "In a plant's brain, plays sparkle every 4 seconds, so that others can find the plant by its sound."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->4[time_seconds]",
      "valueType": "number:<number>",
      "value": 4,
      "valueLabel": "4",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->happy`

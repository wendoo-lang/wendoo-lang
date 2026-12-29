```brain noframe
{ "tile": "${tileId}" }
```

# Happy

A short, joyful sound, for when something goes well, such as finding food or meeting another of its kind.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->gt",
        "tile.literal->number:<number>->0.9",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->happy"
      ],
      "children": [],
      "comment": "Each time the actor's energy rises above 90 of 100, plays happy."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.9",
      "valueType": "number:<number>",
      "value": 0.9,
      "valueLabel": "0.9",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->yum`

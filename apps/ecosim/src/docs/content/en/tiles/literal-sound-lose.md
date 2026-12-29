```brain noframe
{ "tile": "${tileId}" }
```

# Lose

A sound of failure, for a creature that has missed its goal or is about to die.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->lt",
        "tile.literal->number:<number>->0.1",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->lose"
      ],
      "children": [],
      "comment": "Each time the actor's energy falls below 10 of 100, plays lose."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.1",
      "valueType": "number:<number>",
      "value": 0.1,
      "valueLabel": "0.1",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->win`

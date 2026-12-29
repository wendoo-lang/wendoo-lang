```brain noframe
{ "tile": "${tileId}" }
```

# Win

A sound of success, for a creature that has reached its goal.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->lose",
        "tile.modifier->modifier.distance.nearby",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->win"
      ],
      "children": [],
      "comment": "When an actor within 100 pixels plays lose, plays win."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->lose`

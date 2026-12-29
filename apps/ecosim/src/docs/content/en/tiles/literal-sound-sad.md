```brain noframe
{ "tile": "${tileId}" }
```

# Sad

A sad sound, for a loss, for hunger, or to show pity for another creature.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->ouch",
        "tile.modifier->modifier.distance.nearby",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->sad"
      ],
      "children": [],
      "comment": "When an actor within 100 pixels plays ouch, plays sad."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->lose`

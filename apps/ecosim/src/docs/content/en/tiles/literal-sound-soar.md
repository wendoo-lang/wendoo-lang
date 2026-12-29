```brain noframe
{ "tile": "${tileId}" }
```

# Soar

A long, smooth sound, for a creature that wanders freely or sets off for a place far away.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant",
        "tile.modifier->modifier.distance.faraway"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->soar"
          ],
          "children": [],
          "comment": "Plays soar on the way."
        }
      ],
      "comment": "While a plant is in sight at least 300 pixels away, moves toward the nearest such plant."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->zoom`

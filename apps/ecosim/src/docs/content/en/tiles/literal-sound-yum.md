```brain noframe
{ "tile": "${tileId}" }
```

# Yum

A sound of enjoying food, for a creature that is eating. Others that hear it can find the food, or the eater.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.eat"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->yum"
          ],
          "children": [],
          "comment": "Plays yum for as long as it touches the plant."
        }
      ],
      "comment": "While touching a plant, takes a bite of it, at most once a second."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->happy`

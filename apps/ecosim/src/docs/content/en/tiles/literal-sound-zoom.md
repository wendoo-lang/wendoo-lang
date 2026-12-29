```brain noframe
{ "tile": "${tileId}" }
```

# Zoom

A fast, rushing sound, for a creature that starts to run or chases another.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->zoom"
      ],
      "children": [],
      "comment": "When a herbivore comes into sight, plays zoom one time."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "While a herbivore is in sight, moves quickly toward the nearest one."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->soar`

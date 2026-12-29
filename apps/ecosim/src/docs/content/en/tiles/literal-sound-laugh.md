```brain noframe
{ "tile": "${tileId}" }
```

# Laugh

A laughing sound, for fun or to answer another creature.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->ouch",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->laugh"
      ],
      "children": [],
      "comment": "When a herbivore plays ouch, laughs."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->happy`

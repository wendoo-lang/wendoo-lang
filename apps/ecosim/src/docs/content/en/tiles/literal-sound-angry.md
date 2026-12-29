```brain noframe
{ "tile": "${tileId}" }
```

# Angry

An angry sound, for warning others off or for a hunter that is after its prey.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->angry"
      ],
      "children": [],
      "comment": "While another carnivore is within 100 pixels, plays angry, again and again."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->scared`

```brain noframe
{ "tile": "${tileId}" }
```

# Surprise

A short, startled sound, for a sudden change, such as something that appears close by.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->surprise"
      ],
      "children": [],
      "comment": "When it touches another actor, plays surprise."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->scared`

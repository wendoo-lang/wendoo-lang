```brain noframe
{ "tile": "${tileId}" }
```

# Ouch

A very short sound of pain, for a creature that runs into something or is bitten.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.barrier_kind.obstacle",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->ouch"
      ],
      "children": [],
      "comment": "When it runs into an obstacle, plays ouch."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->surprise`

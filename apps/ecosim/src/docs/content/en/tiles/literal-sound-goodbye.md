```brain noframe
{ "tile": "${tileId}" }
```

# Goodbye

A farewell sound, for when creatures part or one sets off.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.op->not",
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->goodbye"
      ],
      "children": [],
      "comment": "When the last herbivore goes out of sight, plays goodbye. Also plays it at the start, when none is in sight."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->hello`

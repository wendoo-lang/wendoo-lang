```brain noframe do
{
  "tileId": "tile.out->struct:<Sound>.heard sound",
  "catalog": []
}
```

# Heard Sound

Returns the sound that `tile:tile.sensor->sensor.hear` heard. When several actors are playing sounds, it is the sound of the nearest one, the same actor `tile:tile.literal->struct:<ActorRef>->it` stands for. Use it in the rule with `tile:tile.sensor->sensor.hear`, or in a child rule.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.out->struct:<Sound>.heard sound"
      ],
      "children": [],
      "comment": "When it starts to hear a sound, repeats it one time."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.sensor->sensor.hear`
`tile:tile.actuator->actuator.play_sound`
`tile:tile.literal->struct:<ActorRef>->it`

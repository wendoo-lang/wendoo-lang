```brain noframe
{ "tile": "${tileId}" }
```

# Pew

A very short shooting sound, to go with a blip as it is fired.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.shoot"
      ],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.out->boolean:<boolean>.shot fired"
          ],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->pew"
          ],
          "children": [],
          "comment": "On the frames a blip was put into flight, plays pew."
        }
      ],
      "comment": "When a carnivore is in sight, shoots at the nearest one, up to 2 times per second."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.out->boolean:<boolean>.shot fired`

```brain noframe when
{
  "tileId": "tile.modifier->modifier.distance.nearby",
  "catalog": []
}
```

# Nearby

Makes `see` or `hear` count only what is within 100 pixels.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a plant is within 100 pixels, moves toward the nearest one."
    }
  ],
  "catalog": []
}
```

Nearby does not mean "the closest one". If the nearest plant is 150 pixels away, see with plant and nearby returns false.

A second or third nearby shortens the distance to about 70 or 58 pixels.

## See Also

`tile:tile.modifier->modifier.distance.faraway`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.hear`

```brain noframe when
{
  "tileId": "tile.modifier->modifier.barrier_kind.obstacle",
  "catalog": []
}
```

# Obstacle

Makes `see` or `bump` look for obstacles, the blue-gray blocks in the world, instead of actors. The obstacle it finds becomes the rule's target.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.barrier_kind.obstacle",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.avoid"
      ],
      "children": [],
      "comment": "When an obstacle is within 100 pixels, turns away from it, more strongly the closer it is."
    }
  ],
  "catalog": []
}
```

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.barrier_kind.obstacle"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "While touching an obstacle, moves away from it."
    }
  ],
  "catalog": []
}
```

An obstacle blocks the way and hides what is behind it.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.modifier->modifier.barrier_kind.wall`

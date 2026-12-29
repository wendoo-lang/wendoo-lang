```brain noframe when
{
  "tileId": "tile.modifier->modifier.barrier_kind.wall",
  "catalog": []
}
```

# Wall

Makes `see` or `bump` look for the walls at the edges of the world instead of actors. The wall it finds becomes the rule's target.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.barrier_kind.wall",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "When a wall is within 100 pixels, moves away from it."
    }
  ],
  "catalog": []
}
```

Without `tile:tile.modifier->modifier.distance.nearby`, an actor usually has a wall in sight, because it sees up to 600 pixels away.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.modifier->modifier.barrier_kind.obstacle`

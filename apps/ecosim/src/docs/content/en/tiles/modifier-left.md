```brain noframe when
{
  "tileId": "tile.modifier->modifier.sight_side.left",
  "catalog": []
}
```

# Left

Makes `see` count only what is on the actor's left, more than 45 degrees from the way it faces.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.barrier_kind.obstacle",
        "tile.modifier->modifier.sight_side.left",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.turn.right"
      ],
      "children": [],
      "comment": "When an obstacle is within 100 pixels on the left, turns right."
    }
  ],
  "catalog": []
}
```

It is the actor's own left, not the left of the screen.

## See Also

`tile:tile.modifier->modifier.sight_side.front`
`tile:tile.modifier->modifier.sight_side.right`
`tile:tile.sensor->sensor.see`

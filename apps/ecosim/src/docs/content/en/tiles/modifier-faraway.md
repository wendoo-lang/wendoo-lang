```brain noframe when
{
  "tileId": "tile.modifier->modifier.distance.faraway",
  "catalog": []
}
```

# Far Away

Makes `see` or `hear` count only what is at least 300 pixels away.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.modifier->modifier.distance.faraway"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "When a carnivore is in sight at least 300 pixels away, moves away from it."
    }
  ],
  "catalog": []
}
```

Far away does not mean "the farthest one". Among the actors that are far enough away, the target is the nearest.

A second or third far away raises the distance to about 425 or 520 pixels. An actor sees and hears no farther than 600.

## See Also

`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.hear`

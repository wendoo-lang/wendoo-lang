```brain noframe when
{
  "tileId": "tile.modifier->modifier.sight_side.front",
  "catalog": []
}
```

# In Front

Makes `see` count only what is in front of the actor, up to 45 degrees to either side of the way it faces.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.modifier->modifier.sight_side.front"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.modifier->modifier.slowly"
      ],
      "children": [],
      "comment": "Follows the nearest herbivore in front, slowly."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.sight_side.left`
`tile:tile.modifier->modifier.sight_side.right`
`tile:tile.sensor->sensor.see`

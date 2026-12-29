```brain noframe when
{
  "tileId": "tile.modifier->modifier.actor_kind.herbivore",
  "catalog": []
}
```

# Herbivore

Makes `see`, `bump` or `hear` look only for herbivores. The herbivore it finds becomes the rule's target.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a herbivore is in sight, moves toward the nearest one."
    }
  ],
  "catalog": []
}
```

Herbivores eat plants, and carnivores eat herbivores.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`

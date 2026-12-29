```brain noframe when
{
  "tileId": "tile.modifier->modifier.actor_kind.carnivore",
  "catalog": []
}
```

# Carnivore

Makes `see`, `bump` or `hear` look only for carnivores. The carnivore it finds becomes the rule's target.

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
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "When a carnivore is in sight, moves away from it."
    }
  ],
  "catalog": []
}
```

Carnivores eat herbivores. No actor eats a carnivore.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`

```brain noframe when
{
  "tileId": "tile.modifier->modifier.actor_kind.carnivore",
  "catalog": []
}
```

# Carnivore

Makes `see`, `bump` or `hear` count only carnivores: the sensor returns true only when it finds a carnivore, and its target is a carnivore.

---

Place `tile:tile.modifier->modifier.actor_kind.carnivore` after `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear`. No other built-in tile takes it. Only one of carnivore, herbivore, plant, `tile:tile.modifier->modifier.barrier_kind.obstacle` and `tile:tile.modifier->modifier.barrier_kind.wall` can be placed after one sensor: the editor reports a second one as a problem. Obstacle and wall do not go after `tile:tile.sensor->sensor.hear`. Without any of them, the sensor counts actors of every kind.

After `tile:tile.sensor->sensor.hear`, only the sounds that carnivores play count.

A carnivore is one of the three kinds of actor. It eats herbivores, and no actor eats it.

## Example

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

## See Also

`tile:tile.modifier->modifier.actor_kind.herbivore`
`tile:tile.modifier->modifier.actor_kind.plant`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`

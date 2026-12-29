```brain noframe when
{
  "tileId": "tile.modifier->modifier.actor_kind.plant",
  "catalog": []
}
```

# Plant

Makes `see`, `bump` or `hear` count only plants: the sensor returns true only when it finds a plant, and its target is a plant.

---

Place `tile:tile.modifier->modifier.actor_kind.plant` after `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear`. No other built-in tile takes it. Only one of carnivore, herbivore, plant, `tile:tile.modifier->modifier.barrier_kind.obstacle` and `tile:tile.modifier->modifier.barrier_kind.wall` can be placed after one sensor: the editor reports a second one as a problem. Obstacle and wall do not go after `tile:tile.sensor->sensor.hear`. Without any of them, the sensor counts actors of every kind.

After `tile:tile.sensor->sensor.hear`, only the sounds that plants play count.

A plant is one of the three kinds of actor. It stays at the place where it appears: it cannot move or turn, and when another actor pushes it, it springs back to its place. It eats no other actor, and gains 2 energy per second, up to 100. Herbivores eat it.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.eat"
      ],
      "children": [],
      "comment": "While touching a plant, takes a bite of it, at most once a second."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.actor_kind.herbivore`
`tile:tile.modifier->modifier.actor_kind.carnivore`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`
`tile:tile.actuator->actuator.eat`

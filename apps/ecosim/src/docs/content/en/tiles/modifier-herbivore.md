```brain noframe when
{
  "tileId": "tile.modifier->modifier.actor_kind.herbivore",
  "catalog": []
}
```

# Herbivore

Makes `see`, `bump` or `hear` count only herbivores: the sensor returns true only when it finds a herbivore, and its target is a herbivore.

---

Place `tile:tile.modifier->modifier.actor_kind.herbivore` after `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear`. No other built-in tile takes it. Only one of carnivore, herbivore, plant, `tile:tile.modifier->modifier.barrier_kind.obstacle` and `tile:tile.modifier->modifier.barrier_kind.wall` can be placed after one sensor: the editor reports a second one as a problem. Obstacle and wall do not go after `tile:tile.sensor->sensor.hear`. Without any of them, the sensor counts actors of every kind.

After `tile:tile.sensor->sensor.hear`, only the sounds that herbivores play count.

A herbivore is one of the three kinds of actor. It eats plants, and carnivores eat it.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.modifier->modifier.distance.faraway"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a herbivore is in sight at least 300 pixels away, moves toward the nearest such herbivore."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.actor_kind.carnivore`
`tile:tile.modifier->modifier.actor_kind.plant`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`

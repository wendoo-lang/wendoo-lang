```brain noframe when
{
  "tileId": "tile.modifier->modifier.distance.nearby",
  "catalog": []
}
```

# Nearby

Makes `see` or `hear` count only what is within 100 pixels, and ignore everything farther away. Two nearby tiles shorten the distance to 70.7 pixels, and three to 57.7 pixels.

---

Place `tile:tile.modifier->modifier.distance.nearby` after `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.hear`. No other built-in tile takes it. Up to three can be placed after one sensor, and it cannot be combined with `tile:tile.modifier->modifier.distance.faraway`: the editor reports a fourth nearby, or nearby and far away together, as a problem.

The distance is measured from the actor's center to the other actor's center, which after `tile:tile.sensor->sensor.hear` is the actor playing the sound. After `tile:tile.sensor->sensor.see`, with `tile:tile.modifier->modifier.barrier_kind.obstacle` or `tile:tile.modifier->modifier.barrier_kind.wall`, it is measured from the actor's center to the nearest point of the obstacle's or wall's surface. With `tile:tile.modifier->modifier.sight_side.front`, `tile:tile.modifier->modifier.sight_side.left` or `tile:tile.modifier->modifier.sight_side.right` as well, it is measured to the nearest point of the part on that side.

## It Is a Cutoff

Nearby does not mean "the closest one". It removes everything farther than the distance from what counts. When nothing that counts is within the distance, the sensor returns false. If the nearest carnivore is 150 pixels away, `tile:tile.sensor->sensor.see` with carnivore and nearby returns false, because no carnivore is within 100 pixels.

Among those within the distance, the target is the nearest one.

## More Than One

| Nearby tiles | Counts what is within |
| ------------ | --------------------- |
| 1            | 100 px                |
| 2            | 70.7 px               |
| 3            | 57.7 px               |

A second nearby does not halve 100 pixels to 50. The distance is 100 pixels divided by the square root of the number of nearby tiles: 100, then 100 divided by the square root of 2, which is 70.7, then 100 divided by the square root of 3, which is 57.7.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a plant is within 100 pixels, moves toward the nearest one."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.distance.faraway`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.hear`
`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.eat`

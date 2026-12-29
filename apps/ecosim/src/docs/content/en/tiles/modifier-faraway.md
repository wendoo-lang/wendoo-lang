```brain noframe when
{
  "tileId": "tile.modifier->modifier.distance.faraway",
  "catalog": []
}
```

# Far Away

Makes `see` or `hear` count only what is at least 300 pixels away, and ignore everything closer than that. Two far away tiles lengthen the distance to 424.3 pixels, and three to 519.6 pixels.

---

Place `tile:tile.modifier->modifier.distance.faraway` after `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.hear`. No other built-in tile takes it. Up to three can be placed after one sensor, and it cannot be combined with `tile:tile.modifier->modifier.distance.nearby`: the editor reports a fourth far away, or far away and nearby together, as a problem.

The distance is measured from the actor's center to the other actor's center, which after `tile:tile.sensor->sensor.hear` is the actor playing the sound. After `tile:tile.sensor->sensor.see`, with `tile:tile.modifier->modifier.barrier_kind.obstacle` or `tile:tile.modifier->modifier.barrier_kind.wall`, it is measured from the actor's center to the nearest point of the obstacle's or wall's surface. With `tile:tile.modifier->modifier.sight_side.front`, `tile:tile.modifier->modifier.sight_side.left` or `tile:tile.modifier->modifier.sight_side.right` as well, it is measured to the nearest point of the part on that side.

## It Is a Cutoff

Far away does not mean "the farthest one". It removes everything closer than the distance from what counts. When nothing that counts is at least that far away, the sensor returns false. If the only carnivore in sight is 200 pixels away, `tile:tile.sensor->sensor.see` with carnivore and far away returns false, because no carnivore is at least 300 pixels away.

Among those far enough away, the target is the nearest one.

## More Than One

| Far away tiles | Counts what is at least | Distances that count |
| -------------- | ----------------------- | -------------------- |
| 1              | 300 px away             | 300 to 600 px        |
| 2              | 424.3 px away           | 424.3 to 600 px      |
| 3              | 519.6 px away           | 519.6 to 600 px      |

A second far away does not double 300 pixels to 600. The distance is 300 pixels times the square root of the number of far away tiles: 300, then 300 times the square root of 2, which is 424.3, then 300 times the square root of 3, which is 519.6.

Sight and hearing reach only 600 pixels, so each far away tile narrows the distances at which something can be seen or heard, instead of reaching farther.

## Example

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

## See Also

`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.hear`
`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.turn`

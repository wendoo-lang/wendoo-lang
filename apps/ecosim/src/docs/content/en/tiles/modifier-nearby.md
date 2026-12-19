```brain noframe when
{
  "tileId": "tile.modifier->modifier.distance.nearby",
  "catalog": []
}
```

# Nearby

Makes `see` count only actors within 100 pixels, and ignore every actor farther away. Two nearby tiles shorten the distance to 70.7 pixels, and three to 57.7 pixels.

---

Place `tile:tile.modifier->modifier.distance.nearby` after `tile:tile.sensor->sensor.see`. No other tile takes it. Up to three can be placed after one `tile:tile.sensor->sensor.see`, and it cannot be combined with `tile:tile.modifier->modifier.distance.faraway`: the editor reports a fourth nearby, or nearby and far away together, as a problem.

The distance is measured from the actor's center to the other actor's center.

## It Is a Cutoff

Nearby does not mean "the closest one". It removes every actor farther than the distance from the ones that count. When no actor is within the distance, `tile:tile.sensor->sensor.see` returns false. If the nearest carnivore is 150 pixels away, `tile:tile.sensor->sensor.see` with carnivore and nearby returns false, because no carnivore is within 100 pixels.

Among the actors within the distance, the target is the nearest one.

## More Than One

| Nearby tiles | Counts actors within |
| ------------ | -------------------- |
| 1            | 100 px               |
| 2            | 70.7 px              |
| 3            | 57.7 px              |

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
`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.eat`

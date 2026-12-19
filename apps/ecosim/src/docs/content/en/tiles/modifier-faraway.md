# Far Away

Limits a sensor to creatures AT LEAST a distance away and ignores every creature closer than that. It is a cutoff: when no creature is at least that far away, the sensor does not fire at all. One far away keeps creatures at least 300 pixels away, two at least about 424, three at least about 520 -- each extra tile multiplies the squared distance, so the distance itself grows by the square root of the count. Three is the most you can add, and sight reaches only 600 pixels, so with three, only creatures from about 520 to 600 pixels away can be seen.

---

Attach `tile:tile.modifier->modifier.distance.faraway` to `tile:tile.sensor->sensor.see` to notice
only the creatures that are off in the distance.

## It is a cutoff

Far away does not mean "pick the most distant one you can find". It is a cutoff: creatures closer
than the distance are ignored. If the only carnivore around is 200 pixels away and you added far
away, the rule does not fire, because no carnivore is at least 300 pixels away.

Among the creatures far enough away, the target is still the **nearest** of them: the nearest
creature that is far enough away.

## Adding more than one

| Far away tiles | Keeps creatures at least | Visible distances      |
| -------------- | ------------------------ | ---------------------- |
| 1              | 300 px                   | 300 to 600 px          |
| 2              | about 424 px             | 424 to 600 px          |
| 3              | about 520 px             | 520 to 600 px          |

A second far away does not double 300 to 600. The tile works on the **squared** distance and
multiplies that by the number of tiles, so the distance you actually get is 300 times the square
root of the count: 300, then 300 * sqrt(2) = 424.3, then 300 * sqrt(3) = 519.6.

Sight itself reaches only 600 pixels, so each extra tile narrows the range of distances at which a
creature can be seen, instead of extending it.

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
      "comment": "When a carnivore is seen far away, move away from it."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.sensor->sensor.see`
`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.turn`

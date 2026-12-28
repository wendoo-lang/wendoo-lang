```brain noframe when
{
  "tileId": "tile.modifier->modifier.sight_side.left",
  "catalog": []
}
```

# Left

Makes `see` count only what is on the actor's left, more than 45 degrees from the way it faces, and ignore everything else it can see.

---

Place `tile:tile.modifier->modifier.sight_side.left` after `tile:tile.sensor->sensor.see`. No other built-in tile takes it: the left that `tile:tile.actuator->actuator.turn` takes is another tile, which turns the actor. Only one of left, `tile:tile.modifier->modifier.sight_side.front` and `tile:tile.modifier->modifier.sight_side.right` can be placed after one `tile:tile.sensor->sensor.see`: the editor reports a second one as a problem. Without any of them, `tile:tile.sensor->sensor.see` counts what is on every side.

It can be combined with a kind, such as `tile:tile.modifier->modifier.barrier_kind.obstacle`, and with `tile:tile.modifier->modifier.distance.nearby` or `tile:tile.modifier->modifier.distance.faraway`, in any order.

## What Counts

Left begins where in front ends, 45 degrees to the left of the way the actor faces, and reaches as far as the actor can see on that side: 117 degrees for a carnivore or a herbivore, and all the way to its back for a plant.

- An actor counts when its center is there.
- An obstacle or a wall counts when any part of it is there, even when its nearest point is on another side. The distance to it is measured to the nearest point of the part on the left, and that point must not be hidden behind another obstacle.
- Among those that count, the target is the nearest one, though something on another side may be nearer.

`tile:tile.literal->struct:<ActorRef>->it` and the actions act on the target as they do without left. For an obstacle or a wall, they use the nearest point of the whole.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.barrier_kind.obstacle",
        "tile.modifier->modifier.sight_side.left",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.turn.right"
      ],
      "children": [],
      "comment": "When an obstacle is within 100 pixels on the left, turns right."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.sight_side.front`
`tile:tile.modifier->modifier.sight_side.right`
`tile:tile.sensor->sensor.see`
`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.barrier_kind.obstacle`

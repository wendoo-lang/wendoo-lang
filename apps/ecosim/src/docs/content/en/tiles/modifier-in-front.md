```brain noframe when
{
  "tileId": "tile.modifier->modifier.sight_side.front",
  "catalog": []
}
```

# In Front

Makes `see` count only what is in front of the actor, within 45 degrees to either side of the way it faces, and ignore everything else it can see.

---

Place `tile:tile.modifier->modifier.sight_side.front` after `tile:tile.sensor->sensor.see`. No other built-in tile takes it. Only one of in front, `tile:tile.modifier->modifier.sight_side.left` and `tile:tile.modifier->modifier.sight_side.right` can be placed after one `tile:tile.sensor->sensor.see`: the editor reports a second one as a problem. Without any of them, `tile:tile.sensor->sensor.see` counts what is on every side.

It can be combined with a kind, such as `tile:tile.modifier->modifier.barrier_kind.obstacle`, and with `tile:tile.modifier->modifier.distance.nearby` or `tile:tile.modifier->modifier.distance.faraway`, in any order.

## What Counts

In front is the quarter of a circle that points the way the actor faces: up to 45 degrees to its left and up to 45 degrees to its right. Exactly 45 degrees counts as in front. It is the same for every kind of actor.

- An actor counts when its center is there.
- An obstacle or a wall counts when any part of it is there, even when its nearest point is on another side. The distance to it is measured to the nearest point of the part in front, and that point must not be hidden behind another obstacle.
- Among those that count, the target is the nearest one, though something on another side may be nearer.

`tile:tile.literal->struct:<ActorRef>->it` and the actions act on the target as they do without in front. For an obstacle or a wall, they use the nearest point of the whole.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.modifier->modifier.sight_side.front"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.modifier->modifier.slowly"
      ],
      "children": [],
      "comment": "Follows the nearest herbivore in front, slowly."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.sight_side.left`
`tile:tile.modifier->modifier.sight_side.right`
`tile:tile.sensor->sensor.see`
`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.barrier_kind.obstacle`

```brain noframe when
{
  "tileId": "${tileId}",
  "catalog": []
}
```

# Detect

Returns true when what it looks for is anywhere in the world, even behind the actor or hidden by an obstacle. The nearest one it finds becomes the rule's target. Without modifiers, it looks for actors of every kind.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "${tileId}",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "When a carnivore is within 100 pixels, even behind the actor, moves quickly away from it."
    }
  ],
  "catalog": []
}
```

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "${tileId}",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "Moves toward the nearest plant, wherever it is in the world."
    }
  ],
  "catalog": []
}
```

## Modifiers

All of them are optional.

| Modifier | Looks only for |
| --- | --- |
| `tile:tile.modifier->modifier.actor_kind.carnivore` `tile:tile.modifier->modifier.actor_kind.herbivore` `tile:tile.modifier->modifier.actor_kind.plant` | Actors of that kind |
| `tile:tile.modifier->modifier.barrier_kind.obstacle` `tile:tile.modifier->modifier.barrier_kind.wall` | Obstacles, or the walls of the world |
| `tile:tile.modifier->modifier.distance.nearby` | Things within 100 pixels |
| `tile:tile.modifier->modifier.distance.faraway` | Things at least 300 pixels away |
| `tile:tile.modifier->modifier.sight_side.front` `tile:tile.modifier->modifier.sight_side.left` `tile:tile.modifier->modifier.sight_side.right` | Things on that side of the actor |

## Good to Know

- `tile:tile.sensor->sensor.see` finds only what the actor could really see: up to 600 pixels away, and not behind an obstacle. Use `tile:${tileId}` when that should not matter.
- Moving toward something hidden can run the actor into the obstacle in between.
- Detect goes first on the **WHEN** side.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.actuator->actuator.move`

```brain noframe when
{ "tile": "tile.sensor->sensor.see" }
```

# See

Returns true when the actor can see another actor. The nearest one it sees becomes the rule's target, which `it` stands for. With obstacle or wall, it looks for those instead of actors.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a herbivore is within 100 pixels, moves toward the nearest one."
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
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "When any carnivore is in sight, moves quickly away from it."
    }
  ],
  "catalog": []
}
```

## Modifiers

All of them are optional. Without any, see looks for actors of every kind, on every side.

| Modifier | Looks only for |
| --- | --- |
| `tile:tile.modifier->modifier.actor_kind.carnivore` `tile:tile.modifier->modifier.actor_kind.herbivore` `tile:tile.modifier->modifier.actor_kind.plant` | Actors of that kind |
| `tile:tile.modifier->modifier.barrier_kind.obstacle` `tile:tile.modifier->modifier.barrier_kind.wall` | Obstacles, or the walls of the world |
| `tile:tile.modifier->modifier.distance.nearby` | Things within 100 pixels |
| `tile:tile.modifier->modifier.distance.faraway` | Things at least 300 pixels away |
| `tile:tile.modifier->modifier.sight_side.front` `tile:tile.modifier->modifier.sight_side.left` `tile:tile.modifier->modifier.sight_side.right` | Things on that side of the actor |

## Good to Know

- An actor sees up to 600 pixels away. Carnivores and herbivores cannot see behind themselves. Plants see all the way around.
- Obstacles hide the actors behind them.
- See goes first on the **WHEN** side.
- `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat` and `tile:tile.actuator->actuator.shoot` act on the target when you do not name another one.

## See Also

`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<ActorRef>->it`

```assistant
- Sight of creatures is refreshed every third think, each creature on its own phase, so a creature right on a distance line can read true on some thinks and false on others. Obstacles and walls are looked for on every think.
```

```brain noframe when
{
  "tileId": "tile.sensor->sensor.bump",
  "catalog": []
}
```

# Bump

Returns true while the actor is touching another actor, which becomes the rule's target. With obstacle or wall, it looks for those instead of actors.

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
      "comment": "While touching a plant, takes a bite of it."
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
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly",
        "tile.modifier->modifier.quickly",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "While touching a carnivore, moves away from it as fast as possible."
    }
  ],
  "catalog": []
}
```

## Modifiers

All of them are optional. Without any, touching an actor of any kind counts.

| Modifier | Returns true only for |
| --- | --- |
| `tile:tile.modifier->modifier.actor_kind.carnivore` `tile:tile.modifier->modifier.actor_kind.herbivore` `tile:tile.modifier->modifier.actor_kind.plant` | Actors of that kind |
| `tile:tile.modifier->modifier.barrier_kind.obstacle` `tile:tile.modifier->modifier.barrier_kind.wall` | Obstacles, or the walls of the world |

## Good to Know

- It stays true on every frame the two touch. Add `tile:tile.shaper->once` to act one time for each touch.
- It works on every side, so an actor notices what touches it from behind, where it cannot see.
- Bump goes first on the **WHEN** side.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.hear`
`tile:tile.actuator->actuator.eat`
`tile:tile.literal->struct:<ActorRef>->it`

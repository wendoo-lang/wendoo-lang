# Default Wandering

One rule that keeps an actor moving around the world when it has nothing better to do.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame, wanders, at the default priority of 0.5."
    }
  ],
  "catalog": []
}
```

The empty **WHEN** side makes the rule fire on every frame. The actor heads for a random place, picks a new one every few seconds, and steers away from walls and obstacles.

## Together with Other Moves

When several moves fire on the same frame, they are combined, and `tile:tile.parameter->parameter.priority` sets how much each one counts. Give the moves that matter more a higher priority, such as 5, and they easily win over the wandering. The order of the rules does not matter.

## Wandering Only Otherwise

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a plant is in sight, moves toward the nearest one."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame the rule above does not fire, wanders."
    }
  ],
  "catalog": []
}
```

An **ELSE** rule fires only when the rule directly above it does not. The two moves never act on the same frame, so neither needs a priority.

## Try Changing It

- **Wander slowly.** Add `tile:tile.modifier->modifier.slowly` after wander. It uses less energy.
- **Wander only with energy to spare.** Put a condition on the **WHEN** side, such as the actor's `tile:tile.accessor->struct:<ActorRef>->energy pct` above a number.

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.parameter->parameter.priority`
`concept:trigger-modes`

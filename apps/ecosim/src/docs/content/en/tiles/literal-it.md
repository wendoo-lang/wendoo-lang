```brain noframe
{ "tile": "${tileId}" }
```

# It

Stands for the rule's target: the actor, obstacle or wall that `see`, `bump` or `hear` found. The sensor can be on the rule's own **WHEN** side, or on that of a rule it is nested under.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.op->and",
        "tile.literal->struct:<ActorRef>->it",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->lt",
        "tile.literal->number:<number>->0.5"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When the nearest herbivore in sight is less than half full, moves toward it."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.5",
      "valueType": "number:<number>",
      "value": 0.5,
      "valueLabel": "0.5",
      "displayFormat": "default"
    }
  ]
}
```

Use `it` to read something about the target, such as its `tile:tile.accessor->struct:<ActorRef>->energy pct` or its `tile:tile.accessor->struct:<ActorRef>->position`.

## Good to Know

- `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat` and `tile:tile.actuator->actuator.shoot` act on the target by themselves, so you rarely need to place `it` after them.
- The target can change from one frame to the next. To stay with one actor, assign `it` to an actor variable, created with `tile:tile.var.factory->struct:<ActorRef>`.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<ActorRef>->me`

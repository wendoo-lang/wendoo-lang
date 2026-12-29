```brain noframe
{ "tile": "${tileId}" }
```

# Me

Stands for the actor running the brain. Every actor runs its own copy of its kind's brain, so `me` is a different actor in each copy.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->lt",
        "tile.literal->number:<number>->0.3"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander",
        "tile.modifier->modifier.slowly"
      ],
      "children": [],
      "comment": "While the actor's energy is below 30 of 100, wanders slowly, which costs less energy."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.3",
      "valueType": "number:<number>",
      "value": 0.3,
      "valueLabel": "0.3",
      "displayFormat": "default"
    }
  ]
}
```

Use it to read the actor's own values, such as its `tile:tile.accessor->struct:<ActorRef>->energy pct` or its `tile:tile.accessor->struct:<ActorRef>->position`.

## See Also

`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.accessor->struct:<ActorRef>->energy pct`
`tile:tile.accessor->struct:<ActorRef>->position`

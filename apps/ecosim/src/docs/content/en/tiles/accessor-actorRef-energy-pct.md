```brain noframe
{ "tile": "${tileId}" }
```

# Energy Pct

Returns how full the energy of the actor before it is, as a number from 0 to 1. Half full is 0.5, not 50.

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
        "tile.actuator->actuator.say",
        "tile.literal->string:<string>->Hungry"
      ],
      "children": [],
      "comment": "While the actor's energy is below 30 of 100, shows Hungry."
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
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Hungry",
      "valueType": "string:<string>",
      "value": "Hungry",
      "valueLabel": "Hungry",
      "displayFormat": "default"
    }
  ]
}
```

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant",
        "tile.op->and",
        "tile.literal->struct:<ActorRef>->it",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->gt",
        "tile.literal->number:<number>->0.5"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When the nearest plant in sight is more than half full, moves toward it."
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

An actor whose energy reaches 0 dies.

## See Also

`tile:tile.actuator->actuator.eat`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.literal->struct:<ActorRef>->it`

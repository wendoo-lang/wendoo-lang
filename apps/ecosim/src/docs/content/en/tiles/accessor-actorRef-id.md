```brain noframe
{ "tile": "${tileId}" }
```

# Id

Returns the id of the actor before it: a number that no other actor has. Two actors are the same one when their ids are equal.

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
        "tile.accessor->struct:<ActorRef>->id",
        "tile.op->eq",
        "tile.var->xPrey00000000001",
        "tile.accessor->struct:<ActorRef>->id"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When the nearest herbivore in sight is the one that prey holds, moves toward it."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xPrey00000000001",
      "varName": "prey",
      "varType": "struct:<ActorRef>",
      "uniqueId": "xPrey00000000001"
    }
  ]
}
```

## See Also

`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.var.factory->struct:<ActorRef>`

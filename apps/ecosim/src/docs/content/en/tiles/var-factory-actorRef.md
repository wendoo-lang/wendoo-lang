```brain noframe
{ "tile": "${tileId}" }
```

# Create an Actor Variable

Creates a new actor variable, with a name you choose. An actor variable holds one actor, such as the one `see` found, so that the brain can keep acting on it on later frames.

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
        "tile.var->xPrey00000000001",
        "tile.op->assign",
        "tile.literal->struct:<ActorRef>->it"
      ],
      "children": [],
      "comment": "When a herbivore is within 100 pixels, stores the nearest one in prey."
    },
    {
      "version": 1,
      "when": [
        "tile.var->xPrey00000000001"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.var->xPrey00000000001"
      ],
      "children": [],
      "comment": "While prey holds a herbivore that is alive, moves toward it, even after it is out of sight."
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

## Good to Know

- The variable holds **nothing**, which means there is no value at all, until a rule assigns it an actor.
- It stays with that actor, even when the rule's target changes.
- When the actor dies, the variable counts as holding nothing. A rule with only the variable on its **WHEN** side stops firing.

## See Also

`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.op->assign`
`concept:variables`
`concept:nothing`

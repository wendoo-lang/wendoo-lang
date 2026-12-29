```brain noframe
{ "tile": "${tileId}" }
```

# Create a Vector2 Variable

Creates a new vector2 variable, with a name you choose. A vector2 is a pair of numbers, x and y, such as a place in the world.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xHome00000000001",
        "tile.op->assign",
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->position"
      ],
      "children": [],
      "comment": "When the page is entered, stores the place where the actor is in home."
    },
    {
      "version": 1,
      "when": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->position",
        "tile.accessor->struct:<Vector2>->x",
        "tile.op->sub",
        "tile.var->xHome00000000001",
        "tile.accessor->struct:<Vector2>->x",
        "tile.op->gt",
        "tile.literal->number:<number>->300"
      ],
      "do": [
        "tile.actuator->actuator.say",
        "tile.literal->string:<string>->Far from home"
      ],
      "children": [],
      "comment": "While the actor is more than 300 pixels to the right of home, shows Far from home."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xHome00000000001",
      "varName": "home",
      "varType": "struct:<Vector2>",
      "uniqueId": "xHome00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->300",
      "valueType": "number:<number>",
      "value": 300,
      "valueLabel": "300",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Far from home",
      "valueType": "string:<string>",
      "value": "Far from home",
      "valueLabel": "Far from home",
      "displayFormat": "default"
    }
  ]
}
```

## Good to Know

- The variable holds 0 for both x and y until a rule assigns it another value.
- Assigned an actor's `tile:tile.accessor->struct:<ActorRef>->position`, it keeps that place. It does not follow the actor.

## See Also

`tile:tile.accessor->struct:<Vector2>->x`
`tile:tile.accessor->struct:<Vector2>->y`
`tile:tile.accessor->struct:<ActorRef>->position`
`concept:variables`

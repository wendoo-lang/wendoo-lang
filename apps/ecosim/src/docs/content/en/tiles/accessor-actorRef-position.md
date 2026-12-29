```brain noframe
{ "tile": "${tileId}" }
```

# Position

Returns where the actor before it is in the world, as a vector2: x and y in pixels. Assigning a vector2 to it moves the actor there at once.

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
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->10[time_seconds]"
      ],
      "do": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->position",
        "tile.op->assign",
        "tile.var->xHome00000000001"
      ],
      "children": [],
      "comment": "Every 10 seconds, moves the actor back to the place home holds."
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
      "tileId": "tile.literal->number:<number>->10[time_seconds]",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## Good to Know

- The world is 1024 pixels wide and 768 pixels tall. x starts at the left edge, and y starts at the top edge and grows down the screen.
- A variable assigned a position keeps that place. It does not follow the actor.

## See Also

`tile:tile.accessor->struct:<Vector2>->x`
`tile:tile.accessor->struct:<Vector2>->y`
`tile:tile.var.factory->struct:<Vector2>`

```brain noframe
{ "tile": "${tileId}" }
```

# X

Returns the x number of the vector2 before it. For a place in the world, x is the distance in pixels from the left edge: 0 at the left edge, 1024 at the right edge.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->position",
        "tile.accessor->struct:<Vector2>->x",
        "tile.op->gt",
        "tile.literal->number:<number>->512"
      ],
      "do": [
        "tile.actuator->actuator.say",
        "tile.literal->string:<string>->East side"
      ],
      "children": [],
      "comment": "While the actor is in the right half of the world, shows East side."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->512",
      "valueType": "number:<number>",
      "value": 512,
      "valueLabel": "512",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->East side",
      "valueType": "string:<string>",
      "value": "East side",
      "valueLabel": "East side",
      "displayFormat": "default"
    }
  ]
}
```

After a vector2 variable, x can also be assigned a number. Its y stays the same.

## See Also

`tile:tile.accessor->struct:<Vector2>->y`
`tile:tile.accessor->struct:<ActorRef>->position`
`tile:tile.var.factory->struct:<Vector2>`

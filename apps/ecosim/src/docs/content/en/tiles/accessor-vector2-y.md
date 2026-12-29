```brain noframe
{ "tile": "${tileId}" }
```

# Y

Returns the y number of the vector2 before it. For a place in the world, y is the distance in pixels from the top edge: 0 at the top edge, 768 at the bottom edge. y grows down the screen.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->position",
        "tile.accessor->struct:<Vector2>->y",
        "tile.op->lt",
        "tile.literal->number:<number>->100"
      ],
      "do": [
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.direction.south"
      ],
      "children": [],
      "comment": "While the actor is within 100 pixels of the top edge, turns to face south, down the screen."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->100",
      "valueType": "number:<number>",
      "value": 100,
      "valueLabel": "100",
      "displayFormat": "default"
    }
  ]
}
```

After a vector2 variable, y can also be assigned a number. Its x stays the same.

## See Also

`tile:tile.accessor->struct:<Vector2>->x`
`tile:tile.accessor->struct:<ActorRef>->position`
`tile:tile.var.factory->struct:<Vector2>`

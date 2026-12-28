```brain noframe
{ "tile": "${tileId}" }
```

# X

Returns the x number of the vector2 before it. For a place in the world, x is the distance in pixels from the left edge of the world: 0 at the left edge, 1024 at the right edge.

---

Place `tile:tile.accessor->struct:<Vector2>->x` directly after a vector2, on either side of a rule:

- a vector2 variable, created with `tile:tile.var.factory->struct:<Vector2>`;
- the `tile:tile.accessor->struct:<ActorRef>->position` of an actor, an obstacle or a wall, such as the position of `tile:tile.literal->struct:<ActorRef>->me` or `tile:tile.literal->struct:<ActorRef>->it`;
- `tile:tile.literal->struct:<Vector2>->origin`, whose x is 0.

It returns a number, which can go wherever a number can go: in a comparison, in math, or after `tile:tile.actuator->actuator.say`.

## Assigning X

x can be assigned on the **DO** side: place the vector2, `tile:tile.accessor->struct:<Vector2>->x`, `tile:tile.op->assign`, then a number. x changes, and y keeps its value.

- After a vector2 variable, the variable's x changes.
- After the position of an actor variable, the actor that variable holds moves sideways to that x, at once, as `tile:tile.accessor->struct:<ActorRef>->position` describes. When the variable holds an obstacle or a wall, assigning has no effect.
- After the position of `tile:tile.literal->struct:<ActorRef>->me` or `tile:tile.literal->struct:<ActorRef>->it`, and after `tile:tile.literal->struct:<Vector2>->origin`, x is read only: the editor does not offer `tile:tile.op->assign` after it. To move the actor, assign a whole vector2 to its position.

## Behavior

- If the vector2 before it is a value that is **nothing**, which means there is no value at all, such as the position of an actor that has died, x returns nothing. `concept:nothing` has the details.

## Example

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

## See Also

`tile:tile.accessor->struct:<Vector2>->y`
`tile:tile.accessor->struct:<ActorRef>->position`
`tile:tile.var.factory->struct:<Vector2>`

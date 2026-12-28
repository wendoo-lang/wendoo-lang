```brain noframe
{ "tile": "${tileId}" }
```

# Y

Returns the y number of the vector2 before it. For a place in the world, y is the distance in pixels from the top edge of the world: 0 at the top edge, 768 at the bottom edge, so y grows down the screen.

---

Place `tile:tile.accessor->struct:<Vector2>->y` directly after a vector2, on either side of a rule:

- a vector2 variable, created with `tile:tile.var.factory->struct:<Vector2>`;
- the `tile:tile.accessor->struct:<ActorRef>->position` of an actor, an obstacle or a wall, such as the position of `tile:tile.literal->struct:<ActorRef>->me` or `tile:tile.literal->struct:<ActorRef>->it`;
- `tile:tile.literal->struct:<Vector2>->origin`, whose y is 0.

It returns a number, which can go wherever a number can go: in a comparison, in math, or after `tile:tile.actuator->actuator.say`.

## Assigning Y

y can be assigned on the **DO** side: place the vector2, `tile:tile.accessor->struct:<Vector2>->y`, `tile:tile.op->assign`, then a number. y changes, and x keeps its value.

- After a vector2 variable, the variable's y changes.
- After the position of an actor variable, the actor that variable holds moves up or down to that y, at once, as `tile:tile.accessor->struct:<ActorRef>->position` describes. When the variable holds an obstacle or a wall, assigning has no effect.
- After the position of `tile:tile.literal->struct:<ActorRef>->me` or `tile:tile.literal->struct:<ActorRef>->it`, and after `tile:tile.literal->struct:<Vector2>->origin`, y is read only: the editor does not offer `tile:tile.op->assign` after it. To move the actor, assign a whole vector2 to its position.

## Behavior

- If the vector2 before it is a value that is **nothing**, which means there is no value at all, such as the position of an actor that has died, y returns nothing. `concept:nothing` has the details.

## Example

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

## See Also

`tile:tile.accessor->struct:<Vector2>->x`
`tile:tile.accessor->struct:<ActorRef>->position`
`tile:tile.var.factory->struct:<Vector2>`

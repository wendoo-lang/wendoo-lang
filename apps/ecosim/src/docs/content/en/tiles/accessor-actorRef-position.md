```brain noframe
{ "tile": "${tileId}" }
```

# Position

Returns where the actor before it is in the world, as a vector2: x and y in pixels, measured to the actor's center. Assigning a vector2 to it moves the actor to that place at once.

---

Place `tile:tile.accessor->struct:<ActorRef>->position` directly after an actor, on either side of a rule: `tile:tile.literal->struct:<ActorRef>->me`, `tile:tile.literal->struct:<ActorRef>->it`, or an actor variable created with `tile:tile.var.factory->struct:<ActorRef>`.

## The Vector2 It Returns

- **x** is the distance from the left edge of the world: 0 at the left edge, 1024 at the right edge.
- **y** is the distance from the top edge of the world: 0 at the top edge, 768 at the bottom edge, so y grows down the screen.

Place `tile:tile.accessor->struct:<Vector2>->x` or `tile:tile.accessor->struct:<Vector2>->y` after it to read one of the two numbers, or assign the whole vector2 to a vector2 variable. The position is read on the frame the tile is evaluated: a variable assigned it keeps that place while the actor moves on.

An actor placed where a vector2 is expected, without `tile:tile.accessor->struct:<ActorRef>->position`, is converted to its position.

## The Position of an Obstacle or a Wall

- After an obstacle, position returns the obstacle's center.
- After a wall, it returns the point of the wall nearest to the actor running the brain. For the wall along the left edge, that is x 0 and the actor's own y.

## Moving an Actor

Place the actor, `tile:tile.accessor->struct:<ActorRef>->position`, `tile:tile.op->assign`, then a vector2: a vector2 variable, `tile:tile.literal->struct:<Vector2>->origin`, or another actor's position. The actor is moved to that place on that frame, without traveling there and without any energy cost.

- An actor moved onto an obstacle is pushed out at one of its sides.
- An actor moved to the edge of the world, or up to 15 pixels past it, is pushed back inside by the wall. An actor moved farther out stays outside, and the walls keep it from coming back in.
- An obstacle and a wall do not move: assigning to their position has no effect.
- A plant is pulled back to the place where it stood, as it is after another actor pushes it.
- After the position of an actor variable, `tile:tile.accessor->struct:<Vector2>->x` or `tile:tile.accessor->struct:<Vector2>->y` can be assigned alone: the actor moves to that x, or that y, and keeps the other. After the position of `tile:tile.literal->struct:<ActorRef>->me` or `tile:tile.literal->struct:<ActorRef>->it`, only the whole position can be assigned: the editor does not offer `tile:tile.op->assign` after its x or y.

## Behavior

- If the actor before it is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, position returns nothing, and assigning to it has no effect. `concept:nothing` has the details.

## Examples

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

## See Also

`tile:tile.accessor->struct:<Vector2>->x`
`tile:tile.accessor->struct:<Vector2>->y`
`tile:tile.var.factory->struct:<Vector2>`
`tile:tile.literal->struct:<ActorRef>->me`

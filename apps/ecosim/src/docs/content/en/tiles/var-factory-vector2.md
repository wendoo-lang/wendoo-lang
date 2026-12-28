```brain noframe
{ "tile": "${tileId}" }
```

# Create a Vector2 Variable

Opens a dialog for naming a new vector2 variable, then creates the variable and places its tile where you were adding a tile. A vector2 is a pair of numbers, x and y, such as a place in the world.

---

## Steps

1. In the tile picker, choose `tile:tile.var.factory->struct:<Vector2>`.
2. In the dialog that opens, type the variable's name in the **Name** box. A name is required, and spaces at the start and end of it are removed.
3. Choose **Create**. The variable's tile is placed where you were adding a tile. **Cancel** closes the dialog without creating a variable.

From then on, the tile picker offers the new variable by its name, wherever a vector2 can go. If the brain already has a vector2 variable with the same name, that variable is placed instead of a new one. If the brain already has a variable of another type with that name, the name is not accepted: the dialog says so, and **Create** cannot be chosen until you type another name.

## What the Variable Holds

A vector2 variable holds two numbers, x and y. When it holds a place in the world, they are in pixels: x from 0 at the left edge of the world to 1024 at the right edge, and y from 0 at the top edge to 768 at the bottom edge. `tile:tile.accessor->struct:<ActorRef>->position` returns the place of an actor, an obstacle or a wall this way.

When the brain starts, the variable holds 0 for both x and y, the same value as the `tile:tile.literal->struct:<Vector2>->origin` tile. It keeps its value from one frame to the next, and when the brain goes to another page or restarts a page.

## Assigning the Variable

- **The whole value.** Place the variable on the **DO** side, then `tile:tile.op->assign`, then a vector2: another vector2 variable, `tile:tile.literal->struct:<Vector2>->origin`, or an actor's `tile:tile.accessor->struct:<ActorRef>->position`. An actor placed there, such as `tile:tile.literal->struct:<ActorRef>->me`, is converted to its position.
- **One number.** Place the variable, then `tile:tile.accessor->struct:<Vector2>->x` or `tile:tile.accessor->struct:<Vector2>->y`, then `tile:tile.op->assign`, then a number. Only that number changes; the other keeps its value. This works from the first frame, before the variable has been assigned anything else.

The variable holds a copy of the value assigned to it. Assigning it an actor's position stores where the actor is on that frame: the variable does not follow the actor as it moves.

## Using the Variable

- Followed by `tile:tile.accessor->struct:<Vector2>->x` or `tile:tile.accessor->struct:<Vector2>->y`, it returns that number, which can go wherever a number can go.
- After an actor's `tile:tile.accessor->struct:<ActorRef>->position` and `tile:tile.op->assign`, it moves that actor to the place it holds.
- Where text is expected, such as after `tile:tile.actuator->actuator.say`, it is converted to text: x and y with two decimals, in parentheses, such as `(512.00, 384.00)`.

## Example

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

## See Also

`tile:tile.accessor->struct:<Vector2>->x`
`tile:tile.accessor->struct:<Vector2>->y`
`tile:tile.accessor->struct:<ActorRef>->position`
`tile:tile.op->assign`
`concept:variables`

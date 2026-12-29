```brain noframe
{ "tile": "${tileId}" }
```

# Create an Actor Variable

Opens a dialog for naming a new actor variable, then creates the variable and places its tile where you were adding a tile. An actor variable holds one actor, such as the actor `see` or `hear` found, so that the brain can keep acting on it on later frames.

---

## Steps

1. In the tile picker, choose `tile:tile.var.factory->struct:<ActorRef>`.
2. In the dialog that opens, type the variable's name in the **Name** box. A name is required, and spaces at the start and end of it are removed.
3. Choose **Create**. The variable's tile is placed where you were adding a tile. **Cancel** closes the dialog without creating a variable.

From then on, the tile picker offers the new variable by its name, wherever an actor can go. If the brain already has an actor variable with the same name, that variable is placed instead of a new one. If the brain already has a variable of another type with that name, the name is not accepted: the dialog says so, and **Create** cannot be chosen until you type another name.

## What the Variable Holds

An actor variable holds one actor: a carnivore, a herbivore or a plant. It can also hold an obstacle or a wall. When the brain starts, it holds **nothing**, which means there is no value at all, until a rule assigns it an actor with `tile:tile.op->assign`. It keeps its value from one frame to the next, and when the brain goes to another page or restarts a page.

To assign it an actor, place the variable on the **DO** side, then `tile:tile.op->assign`, then the actor:

- `tile:tile.literal->struct:<ActorRef>->it`, the rule's target: the actor, obstacle or wall that `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear` found;
- `tile:tile.literal->struct:<ActorRef>->me`, the actor running the brain;
- another actor variable.

The variable holds that actor itself, not the rule's target: after the rule's target changes, the variable still holds the actor it was assigned.

## Using the Variable

Place the variable wherever an actor can go, on either side of a rule:

- after `tile:tile.modifier->modifier.movement.toward`, `tile:tile.modifier->modifier.movement.awayfrom` or `tile:tile.modifier->modifier.movement.avoid` of `tile:tile.actuator->actuator.move`, and after toward or away from of `tile:tile.actuator->actuator.turn`;
- after `tile:tile.actuator->actuator.eat` or `tile:tile.actuator->actuator.shoot`;
- followed by `tile:tile.accessor->struct:<ActorRef>->id`, `tile:tile.accessor->struct:<ActorRef>->position`, `tile:tile.accessor->struct:<ActorRef>->energy pct` or `tile:tile.accessor->struct:<ActorRef>->current page`, to read that value of the actor it holds.

As the whole **WHEN** side, the variable is true while it holds an actor that is alive, an obstacle or a wall, and false while it holds nothing or an actor that has died.

Placed where a number is expected, the actor is converted to its id, the number `tile:tile.accessor->struct:<ActorRef>->id` returns. Placed where a vector2 is expected, it is converted to its position, the vector2 `tile:tile.accessor->struct:<ActorRef>->position` returns. Placed where text is expected, such as after `tile:tile.actuator->actuator.say`, it is converted to text: its kind (carnivore, herbivore or plant) and its id, separated by a space, such as `herbivore 12`.

When the variable holds an obstacle or a wall, these values and the actions act as the page for `tile:tile.literal->struct:<ActorRef>->it` describes. It keeps holding it, in sight or not, until a rule assigns it something else.

## When the Actor Dies

An actor dies when its energy reaches 0. From then on, a variable holding it is treated as holding **nothing**, which means there is no value at all:

- a WHEN side made of the variable is false;
- `tile:tile.accessor->struct:<ActorRef>->id`, `tile:tile.accessor->struct:<ActorRef>->position`, `tile:tile.accessor->struct:<ActorRef>->energy pct` and `tile:tile.accessor->struct:<ActorRef>->current page` after it return nothing;
- a move, turn, eat or shoot with the variable placed after it does not act on that frame.

None of these is an error: the rule continues, and the brain keeps running. A new actor that appears in the world later is a different actor, so the variable does not hold it until a rule assigns it. `concept:nothing` has the details.

## Example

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

## See Also

`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.op->assign`
`concept:variables`
`concept:nothing`

```brain noframe
{ "tile": "${tileId}" }
```

# Me

Stands for the actor running the brain. Every actor runs its own copy of its kind's brain, so in each copy `me` is a different actor: the one that copy belongs to.

---

Place `tile:tile.literal->struct:<ActorRef>->me` wherever an actor can go, on either side of any rule. The tile picker offers it in every rule, with or without a sensor.

## What It Is Used For

- **Reading the actor's own values.** Followed by `tile:tile.accessor->struct:<ActorRef>->energy pct`, `tile:tile.accessor->struct:<ActorRef>->position`, `tile:tile.accessor->struct:<ActorRef>->id` or `tile:tile.accessor->struct:<ActorRef>->current page`, it returns that value of the actor running the brain.
- **Moving the actor to a place.** `me`, `tile:tile.accessor->struct:<ActorRef>->position`, `tile:tile.op->assign`, then a vector2 moves the actor there at once, as `tile:tile.accessor->struct:<ActorRef>->position` describes. The x or the y of its position cannot be assigned alone: the editor does not offer `tile:tile.op->assign` after them.
- **Storing the actor in an actor variable,** with `tile:tile.op->assign`, for example to compare its id with the id of another actor later.
- **Showing which actor it is.** `tile:tile.actuator->actuator.say` followed by `me` shows the actor's kind and id, such as `herbivore 12`, in a speech bubble above it.

Placed where a number is expected, `me` is converted to the actor's id; where a vector2 is expected, to its position; and where text is expected, to its kind and its id, separated by a space, such as `herbivore 12`.

## Behavior

- While the brain runs, the actor running it is alive, so `me` is never **nothing**.
- An action aimed at the actor itself has no useful effect. `tile:tile.actuator->actuator.eat` followed by `me` has no effect, because no actor can eat an actor of its own kind. `tile:tile.actuator->actuator.shoot` followed by `me` puts no blip into flight and costs no energy.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.literal->struct:<ActorRef>->me",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->lt",
        "tile.literal->number:<number>->0.3"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander",
        "tile.modifier->modifier.slowly"
      ],
      "children": [],
      "comment": "While the actor's energy is below 30 of 100, wanders slowly, which costs less energy."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.3",
      "valueType": "number:<number>",
      "value": 0.3,
      "valueLabel": "0.3",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.accessor->struct:<ActorRef>->energy pct`
`tile:tile.accessor->struct:<ActorRef>->position`
`tile:tile.var.factory->struct:<ActorRef>`

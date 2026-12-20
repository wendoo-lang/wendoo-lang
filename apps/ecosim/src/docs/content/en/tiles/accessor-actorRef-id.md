```brain noframe
{ "tile": "${tileId}" }
```

# Id

Returns the id of the actor before it: a whole number that no other actor in the world has.

---

Place `tile:tile.accessor->struct:<ActorRef>->id` directly after an actor, on either side of a rule: `tile:tile.literal->struct:<ActorRef>->me`, `tile:tile.literal->struct:<ActorRef>->it`, or an actor variable created with `tile:tile.var.factory->struct:<ActorRef>`. It returns a number, which can go wherever a number can go.

## The Number

The actors are numbered in the order they appear in the world, starting at 0 when the world starts. A new actor that appears later, such as one that replaces an actor that died, gets the next number, never the number of an actor that was in the world before. An actor keeps its id for as long as it lives.

Two actors are the same actor when their ids are equal, so comparing ids tells whether `tile:tile.literal->struct:<ActorRef>->it` is still the actor a variable holds.

The id is read only: the editor does not offer `tile:tile.op->assign` after it.

An actor placed where a number is expected, without `tile:tile.accessor->struct:<ActorRef>->id`, is converted to its id. Placed where text is expected, such as after `tile:tile.actuator->actuator.say`, it is converted to its kind followed by its id, such as `herbivore 12`.

## Behavior

- If the actor before it is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, id returns nothing. `concept:nothing` has the details.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.op->and",
        "tile.literal->struct:<ActorRef>->it",
        "tile.accessor->struct:<ActorRef>->id",
        "tile.op->eq",
        "tile.var->xPrey00000000001",
        "tile.accessor->struct:<ActorRef>->id"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When the nearest herbivore in sight is the one that prey holds, moves toward it."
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

`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.var.factory->struct:<ActorRef>`

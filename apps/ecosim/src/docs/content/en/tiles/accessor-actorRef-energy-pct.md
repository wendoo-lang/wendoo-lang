```brain noframe
{ "tile": "${tileId}" }
```

# Energy Pct

Returns how full the energy of the actor before it is, as a number from 0 to 1: 0 when it has no energy left, 1 when its energy is at the most it can hold.

---

Place `tile:tile.accessor->struct:<ActorRef>->energy pct` directly after an actor, on either side of a rule: `tile:tile.literal->struct:<ActorRef>->me`, `tile:tile.literal->struct:<ActorRef>->it`, or an actor variable created with `tile:tile.var.factory->struct:<ActorRef>`. It returns a number, which can go wherever a number can go, most often in a comparison on the **WHEN** side.

## The Number

The number is the actor's energy divided by the most energy it can hold, which is 100 for every kind of actor. So it is a fraction from 0 to 1, not a percentage from 0 to 100: an actor with 30 energy returns 0.3. To compare it with a percentage, compare with the percentage divided by 100: half full is 0.5.

| Actor     | Starts with   | Over time                                    |
| --------- | ------------- | -------------------------------------------- |
| Carnivore | 0.8 (80 energy) | Loses 4 energy per second, more while moving |
| Herbivore | 0.8 (80 energy) | Loses 1 energy per second, more while moving |
| Plant     | 0.6 (60 energy) | Gains 2 energy per second, up to 100         |

A bite from `tile:tile.actuator->actuator.eat` moves up to 30 energy from the actor eaten to the actor eating, and a hit by a blip from `tile:tile.actuator->actuator.shoot` takes 10. An actor whose energy reaches 0 dies.

The value is read only: the editor does not offer `tile:tile.op->assign` after it.

## Behavior

- If the actor before it is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, energy pct returns nothing, and a comparison with it is false. `concept:nothing` has the details.
- An obstacle and a wall have no energy: after one of them, energy pct returns nothing too.

## Examples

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
        "tile.actuator->actuator.say",
        "tile.literal->string:<string>->Hungry"
      ],
      "children": [],
      "comment": "While the actor's energy is below 30 of 100, shows Hungry."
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
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->string:<string>->Hungry",
      "valueType": "string:<string>",
      "value": "Hungry",
      "valueLabel": "Hungry",
      "displayFormat": "default"
    }
  ]
}
```

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant",
        "tile.op->and",
        "tile.literal->struct:<ActorRef>->it",
        "tile.accessor->struct:<ActorRef>->energy pct",
        "tile.op->gt",
        "tile.literal->number:<number>->0.5"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When the nearest plant in sight is more than half full, moves toward it."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0.5",
      "valueType": "number:<number>",
      "value": 0.5,
      "valueLabel": "0.5",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.actuator->actuator.eat`
`tile:tile.literal->struct:<ActorRef>->me`
`tile:tile.literal->struct:<ActorRef>->it`

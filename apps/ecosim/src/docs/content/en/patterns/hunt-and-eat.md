# Hunt and Eat

Three rules for a carnivore: chase the nearest herbivore, bite one it touches, and wander the rest of the time.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.modifier->modifier.quickly",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "When a herbivore is in sight, moves quickly toward the nearest one, at priority 5."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.eat"
      ],
      "children": [],
      "comment": "While touching a herbivore, takes a bite of it, at most once a second."
    },
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame, wanders, at the default priority of 0.5."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->5",
      "valueType": "number:<number>",
      "value": 5,
      "valueLabel": "5",
      "displayFormat": "default"
    }
  ]
}
```

## How It Works

1. **Chase.** While a herbivore is in sight, the carnivore runs toward the nearest one.
2. **Bite.** `tile:tile.sensor->sensor.bump` finds a herbivore the carnivore is touching, which is close enough for `tile:tile.actuator->actuator.eat`. It bites at most once a second.
3. **Wander.** This rule fires on every frame, so the carnivore keeps moving when there is nothing to chase.

When chasing and wandering both fire, `tile:tile.parameter->parameter.priority` decides which one counts more. At priority 5, the chase easily wins over wandering, which has the default of 0.5.

## Try Changing It

- **Make a grazing herbivore.** Replace both `tile:tile.modifier->modifier.actor_kind.herbivore` tiles with `tile:tile.modifier->modifier.actor_kind.plant`.
- **Chase only what is close.** Add `tile:tile.modifier->modifier.distance.nearby` after the herbivore tile in the first rule.
- **Chase faster.** Add another `tile:tile.modifier->modifier.quickly`. Running uses more energy.

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.eat`
`tile:tile.parameter->parameter.priority`

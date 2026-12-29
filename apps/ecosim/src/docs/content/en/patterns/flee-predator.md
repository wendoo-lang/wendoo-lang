# Flee from Predators

Three rules for a herbivore: run from a carnivore that comes close, run from one that touches it, and wander the rest of the time.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "When a carnivore in sight is within 100 pixels, moves quickly away from it, at priority 5."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "While touching a carnivore, moves quickly away from it, at priority 5."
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

1. **Run from what it sees.** While a carnivore is in sight and within 100 pixels, the herbivore runs away from it.
2. **Run from what it touches.** A herbivore cannot see behind itself. `tile:tile.sensor->sensor.bump` notices a carnivore that catches it from behind.
3. **Wander.** This rule fires on every frame, so the herbivore keeps moving when there is no danger.

When fleeing and wandering both fire, `tile:tile.parameter->parameter.priority` decides which one counts more. At priority 5, fleeing easily wins over wandering, which has the default of 0.5.

## Try Changing It

- **Flee sooner.** Remove `tile:tile.modifier->modifier.distance.nearby` to run from any carnivore in sight.
- **Flee faster.** Add another `tile:tile.modifier->modifier.quickly`. Running uses more energy.
- **Warn the herd.** Add a child rule that plays `tile:tile.literal->struct:<Sound>->scared`, and a rule with `tile:tile.sensor->sensor.hear` that moves away from that sound.

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.parameter->parameter.priority`
`tile:tile.sensor->sensor.hear`

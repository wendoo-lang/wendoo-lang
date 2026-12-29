```brain noframe do
{ "tile": "${tileId}" }
```

# Move

Moves the actor: straight ahead, toward or away from a target, or around the world at random. It acts only on frames its rule fires. Plants cannot move.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a plant is in sight, moves toward the nearest one."
    }
  ],
  "catalog": []
}
```

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame, wanders, at the default priority of 0.5."
    },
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
      "comment": "When a carnivore is within 100 pixels, moves quickly away from it. Priority 5 counts 100 times as much as the wandering."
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

## Modifiers

All of them are optional. Use one direction at most. Without any, the actor moves straight ahead.

| Modifier | Description |
| --- | --- |
| `tile:tile.modifier->modifier.movement.forward` | Straight ahead, the way the actor faces |
| `tile:tile.modifier->modifier.movement.toward` | Toward the target |
| `tile:tile.modifier->modifier.movement.awayfrom` | Away from the target |
| `tile:tile.modifier->modifier.movement.avoid` | Turns away from the target, but only within 120 pixels of it |
| `tile:tile.modifier->modifier.movement.wander` | Toward random places, steering away from walls and obstacles |
| `tile:tile.modifier->modifier.quickly` | Faster. Place up to three for more speed. |
| `tile:tile.modifier->modifier.slowly` | Slower. Place up to three for less speed. |

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Actor` | The target of toward, away from or avoid. Optional, defaults to the rule's target: what `see`, `bump` or `hear` found. |
| `tile:tile.parameter->parameter.priority` | `Number` | How much this move counts against others. Optional, defaults to `0.5`. |

## Good to Know

- When several moves and turns fire on the same frame, they are combined. To make one win, give it a much higher priority, such as 5.
- Only wander keeps clear of walls and obstacles by itself.
- Moving uses energy, and moving faster uses more.
- A herbivore is about twice as fast as a carnivore.

## See Also

`tile:tile.actuator->actuator.turn`
`tile:tile.parameter->parameter.priority`
`tile:tile.sensor->sensor.see`
`tile:tile.literal->struct:<ActorRef>->it`

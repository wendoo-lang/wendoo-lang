```brain noframe do
{
  "tileId": "tile.parameter->parameter.priority",
  "catalog": []
}
```

# Priority

Sets how much a `move` or `turn` counts when several fire on the same frame. Doubling the number makes it count four times as much. Optional, defaults to 0.5.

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
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->10"
      ],
      "children": [],
      "comment": "When a plant is in sight, moves toward the nearest one. Priority 10 counts 400 times as much as the wandering."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
    }
  ]
}
```

Moves and turns on the same frame are combined, and none replaces another. To make one win, give it a much higher priority than the rest.

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.turn`

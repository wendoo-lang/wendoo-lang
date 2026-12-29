```brain noframe do
{
  "tileId": "tile.parameter->parameter.rate",
  "catalog": []
}
```

# Per/Sec

Sets the most shots per second that `shoot` fires, up to 5. Optional, defaults to 2.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.shoot",
        "tile.parameter->parameter.rate",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "When a carnivore is in sight, shoots at the nearest one, up to 5 times per second."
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

## See Also

`tile:tile.actuator->actuator.shoot`
`tile:tile.out->boolean:<boolean>.shot fired`

```brain noframe when
{
  "tileId": "tile.out->boolean:<boolean>.shot fired",
  "catalog": []
}
```

# Shot Fired

Returns true when `tile:tile.actuator->actuator.shoot` fired a blip on this frame. Use it in a child rule of the rule with `tile:tile.actuator->actuator.shoot`, to count the shots or play a sound with each one.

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
        "tile.actuator->actuator.shoot"
      ],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.out->boolean:<boolean>.shot fired"
          ],
          "do": [
            "tile.var->xShots0000000001",
            "tile.op->assign",
            "tile.var->xShots0000000001",
            "tile.op->add",
            "tile.literal->number:<number>->1"
          ],
          "children": [],
          "comment": "On the frames a blip was put into flight, adds 1 to shots."
        }
      ],
      "comment": "When a carnivore is in sight, shoots at the nearest one, up to 2 times per second."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xShots0000000001",
      "varName": "shots",
      "varType": "number:<number>",
      "uniqueId": "xShots0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->1",
      "valueType": "number:<number>",
      "value": 1,
      "valueLabel": "1",
      "displayFormat": "default"
    }
  ]
}
```

A rule can fire without a shot going out, because shoot waits between shots and needs 5 energy for each one.

## See Also

`tile:tile.actuator->actuator.shoot`
`tile:tile.parameter->parameter.rate`
`tile:tile.literal->struct:<Sound>->pew`

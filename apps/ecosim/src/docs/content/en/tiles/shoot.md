```brain noframe do
{ "tile": "${tileId}" }
```

# Shoot

Fires a blip, a small projectile, at the target, or straight ahead when there is no target. Each blip costs the actor 5 energy, and takes 10 energy from the first actor it hits.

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
        "tile.actuator->actuator.shoot",
        "tile.parameter->parameter.rate",
        "tile.literal->number:<number>->3"
      ],
      "children": [],
      "comment": "When a carnivore is within 100 pixels, shoots at the nearest one, up to 3 times per second."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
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
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->pew"
          ],
          "children": [],
          "comment": "On the frames a blip was put into flight, plays pew."
        }
      ],
      "comment": "When a carnivore is in sight, shoots at the nearest one, up to 2 times per second."
    }
  ],
  "catalog": []
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Actor` | The actor, obstacle or wall to shoot at. Optional, defaults to the rule's target: what `see`, `bump` or `hear` found. |
| `tile:tile.parameter->parameter.rate` | `Number` | The most shots per second, up to 5. Optional, defaults to `2`. |

## Good to Know

- A blip hits any actor in its way, even one of the same kind. Walls and obstacles stop it.
- It flies to where the target is now, so it can miss one that is moving.
- An actor with less than 5 energy cannot shoot.
- `tile:tile.out->boolean:<boolean>.shot fired` is true in a child rule when a blip really went out.

## See Also

`tile:tile.out->boolean:<boolean>.shot fired`
`tile:tile.sensor->sensor.see`
`tile:tile.actuator->actuator.turn`

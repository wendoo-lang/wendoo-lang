```brain noframe do
{ "tile": "${tileId}" }
```

# Eat

Takes a bite of the target, at most once a second, which moves up to 30 energy to the actor. The target must be touching the actor or almost touching it. Carnivores eat herbivores, herbivores eat plants, and plants do not eat.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.eat"
      ],
      "children": [],
      "comment": "While touching a plant, takes a bite of it, at most once a second."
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
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [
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
          "comment": "While touching a herbivore, takes a bite of the one it touches."
        }
      ],
      "comment": "When a herbivore is in sight, moves toward the nearest one."
    }
  ],
  "catalog": []
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Actor` | The actor to bite. Optional, defaults to the rule's target: what `see`, `bump` or `hear` found. |

## Good to Know

- An actor can see much farther than it can reach. Use `tile:tile.sensor->sensor.bump` to bite, and `tile:tile.sensor->sensor.see` to chase.
- An actor holds at most 100 energy. One whose energy reaches 0 dies.

## See Also

`tile:tile.sensor->sensor.bump`
`tile:tile.actuator->actuator.move`
`tile:tile.sensor->sensor.see`

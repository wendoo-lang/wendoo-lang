```brain noframe
{ "tile": "${tileId}" }
```

# Create a Sound Variable

Creates a new sound variable, with a name you choose. A sound variable holds one of the sounds, so that one rule can choose a sound and another can play it.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->on-page-entered"
      ],
      "do": [
        "tile.var->xMood00000000001",
        "tile.op->assign",
        "tile.literal->struct:<Sound>->happy"
      ],
      "children": [],
      "comment": "When the page is entered, stores happy in mood."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.var->xMood00000000001",
        "tile.op->assign",
        "tile.literal->struct:<Sound>->scared"
      ],
      "children": [],
      "comment": "When it touches a carnivore, stores scared in mood."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->3[time_seconds]"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.var->xMood00000000001"
      ],
      "children": [],
      "comment": "Every 3 seconds, plays the sound that mood holds."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xMood00000000001",
      "varName": "mood",
      "varType": "struct:<Sound>",
      "uniqueId": "xMood00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3[time_seconds]",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## Good to Know

- The variable holds **nothing**, which means there is no value at all, until a rule assigns it a sound.
- Assigning a sound only stores it. To hear it, place the variable after `tile:tile.actuator->actuator.play_sound`.

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.op->assign`
`concept:variables`

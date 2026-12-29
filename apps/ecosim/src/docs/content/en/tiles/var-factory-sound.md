```brain noframe
{ "tile": "${tileId}" }
```

# Create a Sound Variable

Opens a dialog for naming a new sound variable, then creates the variable and places its tile where you were adding a tile. A sound variable holds one of the sounds, such as `tile:tile.literal->struct:<Sound>->happy`, so that one rule can choose a sound and another rule can play it.

---

## Steps

1. In the tile picker, choose `tile:tile.var.factory->struct:<Sound>`.
2. In the dialog that opens, type the variable's name in the **Name** box. A name is required, and spaces at the start and end of it are removed.
3. Choose **Create**. The variable's tile is placed where you were adding a tile. **Cancel** closes the dialog without creating a variable.

From then on, the tile picker offers the new variable by its name, wherever a sound can go. If the brain already has a sound variable with the same name, that variable is placed instead of a new one. If the brain already has a variable of another type with that name, the name is not accepted: the dialog says so, and **Create** cannot be chosen until you type another name.

## What the Variable Holds

When the brain starts, the variable holds **nothing**, which means there is no value at all, until a rule assigns it a sound. It keeps its value from one frame to the next, and when the brain goes to another page or restarts a page.

To assign it a sound, place the variable on the **DO** side, then `tile:tile.op->assign`, then a sound or another sound variable. This only stores the sound. It does not play it.

## Using the Variable

- After `tile:tile.actuator->actuator.play_sound`, it plays the sound it holds. While it holds nothing, play sound does not act.
- After `tile:tile.sensor->sensor.hear`, it is the sound to listen for. While it holds nothing, the rule does not fire.
- On the **WHEN** side, compare it with a sound using `tile:tile.op->eq` or `tile:tile.op->ne`. While it holds nothing, both comparisons return false.
- Where text is expected, such as after `tile:tile.actuator->actuator.say`, it is converted to the name of the sound, such as `happy`.

## Example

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
    },
    {
      "version": 1,
      "when": [
        "tile.var->xMood00000000001",
        "tile.op->eq",
        "tile.literal->struct:<Sound>->scared"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "While mood is scared, wanders quickly."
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

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.op->assign`
`concept:variables`
`concept:nothing`

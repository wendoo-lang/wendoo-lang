```brain noframe do
{ "tile": "${tileId}" }
```

# Play Sound

Makes the actor play a sound, which other actors can hear. The rule goes on without waiting for the sound to end. The default sound is hello.

---

Place `tile:tile.actuator->actuator.play_sound` on the **DO** side of a rule, followed by a sound or a variable that holds one. While the sound plays, its picture shows in a small bubble beside the actor.

## Parameters

| Parameter                                  | Type     | Description                                                                                   |
| ------------------------------------------ | -------- | --------------------------------------------------------------------------------------------- |
| (anonymous)                                | `Sound`  | The sound to play. Optional. Default: `tile:tile.literal->struct:<Sound>->hello`.             |
| `tile:tile.modifier->modifier.until_done`  | Modifier | Makes the rule wait until the sound ends. Optional. Default: the rule does not wait.          |
| `tile:tile.modifier->modifier.immediately` | Modifier | Cuts off the sound the actor is already playing. Optional. Default: the new sound is dropped. |

## The Sounds

- **Feelings:** `tile:tile.literal->struct:<Sound>->happy`, `tile:tile.literal->struct:<Sound>->sad`, `tile:tile.literal->struct:<Sound>->angry`, `tile:tile.literal->struct:<Sound>->scared`, `tile:tile.literal->struct:<Sound>->surprise`, `tile:tile.literal->struct:<Sound>->bored`
- **Talking:** `tile:tile.literal->struct:<Sound>->hello`, `tile:tile.literal->struct:<Sound>->goodbye`, `tile:tile.literal->struct:<Sound>->laugh`
- **Events:** `tile:tile.literal->struct:<Sound>->win`, `tile:tile.literal->struct:<Sound>->lose`, `tile:tile.literal->struct:<Sound>->yum`, `tile:tile.literal->struct:<Sound>->ouch`
- **Motion:** `tile:tile.literal->struct:<Sound>->zoom`, `tile:tile.literal->struct:<Sound>->soar`, `tile:tile.literal->struct:<Sound>->sparkle`
- **Shooting:** `tile:tile.literal->struct:<Sound>->pew`

They last from about 0.2 to 1.2 seconds.

## One Sound at a Time

An actor plays one sound at a time. A sound started while another is playing is dropped. When several rules want to play a sound, the highest one wins, so put the sound that matters most first:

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
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->scared"
      ],
      "children": [],
      "comment": "While a carnivore is in sight, plays scared, again and again."
    },
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->happy"
      ],
      "children": [],
      "comment": "Plays happy while no carnivore is in sight."
    }
  ],
  "catalog": []
}
```

When a carnivore comes into sight, scared starts as soon as happy has ended. To start it at once, add `tile:tile.modifier->modifier.immediately`, which cuts off the sound that is playing. Only a sound that was itself started with immediately cannot be cut off.

## Behavior

- Every actor can play a sound, plants included. It costs no energy.
- A rule that keeps firing repeats its sound. Place `tile:tile.shaper->once` at the end of the **WHEN** side to play it one time.
- If the sound is **nothing**, which means there is no value at all, no sound plays. `concept:nothing` has the details.

## Examples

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
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->scared"
          ],
          "children": [],
          "comment": "Plays scared while it moves away."
        }
      ],
      "comment": "When a carnivore is within 100 pixels, moves away from it."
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
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound"
      ],
      "children": [],
      "comment": "When a herbivore comes into sight, plays hello one time."
    }
  ],
  "catalog": []
}
```

To play one sound after another, make the first rule wait with `tile:tile.modifier->modifier.until_done`, and set the second rule to THEN:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.plant",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->yum",
        "tile.modifier->modifier.until_done"
      ],
      "children": [],
      "comment": "When it touches a plant, plays yum and waits until it has ended."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->happy"
      ],
      "children": [],
      "comment": "Then plays happy."
    }
  ],
  "catalog": []
}
```

Without until done, the second rule would fire while yum is still playing, and happy would be dropped.

## See Also

`tile:tile.sensor->sensor.hear`
`tile:tile.modifier->modifier.until_done`
`tile:tile.modifier->modifier.immediately`
`tile:tile.var.factory->struct:<Sound>`
`tile:tile.actuator->actuator.say`
`concept:sequencing`
`concept:world-details`

```assistant
- Without until done the action finishes on the think it starts, so a move in the same rule tree keeps steering on every think while the sound lasts.
- One sound per creature at a time. A call made while one lasts is dropped, not queued, and finishes at once, with until done too. With immediately it cuts off the sound that is playing instead, unless that one was started with immediately itself. When none is playing, the first call carried out in rule order gets the turn, so rule order is priority.
- A rule that fires on every think repeats its sound without a pause and starves the sounds of the rules below it that have no immediately. Use once for a sound that marks an event, with immediately where another sound may be playing.
```

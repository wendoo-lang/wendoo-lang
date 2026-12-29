```brain noframe do
{ "tile": "${tileId}" }
```

# Play Sound

Makes the actor play a sound, which other actors can hear. The sound plays on by itself, and the rule goes on without waiting for it. With no sound placed after it, it plays hello.

---

Place `tile:tile.actuator->actuator.play_sound` on the **DO** side of a rule, with the sound directly after it, or a variable that holds a sound.

While the sound plays, its picture shows in a small white bubble at the actor's upper right, or at its left near the right edge of the world.

You hear the sound from your computer. `concept:world-details` has the details, under Sounds.

## Parameters

| Parameter                                  | Type     | Description                                                                                                                                                                       |
| ------------------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (anonymous)                                | `Sound`  | The sound to play. Optional. Default: `tile:tile.literal->struct:<Sound>->hello`.                                                                                                 |
| `tile:tile.modifier->modifier.until_done`  | Modifier | Makes the rule wait until the sound has ended or is cut off. Optional. Default: the rule does not wait.                                                                           |
| `tile:tile.modifier->modifier.immediately` | Modifier | Cuts off the sound the actor is playing, unless that one was started with immediately too. Optional. Default: a sound that is playing is not cut off, and the new one is dropped. |

## The Sounds

- **Feelings:** `tile:tile.literal->struct:<Sound>->happy`, `tile:tile.literal->struct:<Sound>->sad`, `tile:tile.literal->struct:<Sound>->angry`, `tile:tile.literal->struct:<Sound>->scared`, `tile:tile.literal->struct:<Sound>->surprise`, `tile:tile.literal->struct:<Sound>->bored`
- **Talking:** `tile:tile.literal->struct:<Sound>->hello`, `tile:tile.literal->struct:<Sound>->goodbye`, `tile:tile.literal->struct:<Sound>->laugh`
- **Events:** `tile:tile.literal->struct:<Sound>->win`, `tile:tile.literal->struct:<Sound>->lose`, `tile:tile.literal->struct:<Sound>->yum`, `tile:tile.literal->struct:<Sound>->ouch`
- **Motion:** `tile:tile.literal->struct:<Sound>->zoom`, `tile:tile.literal->struct:<Sound>->soar`, `tile:tile.literal->struct:<Sound>->sparkle`
- **Shooting:** `tile:tile.literal->struct:<Sound>->pew`

They last from 0.188 to 1.2 seconds of simulation time. The page of each sound states how long it lasts.

## One Sound at a Time

An actor plays one sound at a time. While its sound lasts, a sound it starts without immediately is dropped, whichever rule or page starts it: it does not cut off the sound that is playing, and it is not saved for later. The same sound started again is dropped too, and does not make the first one longer.

Once the sound has ended, the next `tile:tile.actuator->actuator.play_sound` that is carried out gets the turn. Rules are evaluated from top to bottom, so when several rules want to play a sound, the highest one gets it. If that rule fires on every frame, it gets every turn, and a sound in a rule below it is never played. Put the sound that matters most in the highest rule:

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
      "comment": "Gets a turn only when the rule above does not fire, so happy plays while no carnivore is in sight."
    }
  ],
  "catalog": []
}
```

When a carnivore comes into sight, scared starts as soon as the happy that is playing has ended. In the opposite order, happy would get every turn, and scared would never be played.

## Cutting Off a Sound

With `tile:tile.modifier->modifier.immediately`, play sound does not wait for its turn: the sound the actor is playing stops, and the new one starts on the same frame. In the example above, scared with immediately starts as soon as the carnivore comes into sight, in the middle of happy, and the order of the two rules no longer matters.

- **What is not cut off.** A sound that was started with immediately plays to its end. Every sound started meanwhile is dropped, with immediately too. So a rule that fires on every frame lets its own sound finish, and of two rules that both use immediately, the higher one gets the turn.
- **A rule that waits.** When a sound started with `tile:tile.modifier->modifier.until_done` is cut off, its rule goes on as if the sound had ended.
- **No sound to play.** If the sound placed is nothing, the one that is playing goes on.

## Behavior

- **Every actor can play a sound,** plants included. It costs no energy.
- **A rule that keeps firing** plays its sound over and over, each time starting again when the last one has ended. Place `tile:tile.shaper->once` at the end of the **WHEN** side to play it one time. If another sound is playing on that one frame, the sound is dropped and does not play later, unless `tile:tile.modifier->modifier.immediately` is placed after it to cut the other one off.
- **Simulation time.** At a **Time Scale** of 2.0x a sound lasts half as long. While the simulation is paused, the sound does not end.
- **What you hear.** The speaker button beside **Pause** mutes and unmutes the sounds for you. A web browser plays no sound until you have clicked or pressed a key on the page: a sound that starts before that is not played later. Neither changes what other actors hear, or when the sound ends.
- **When it ends early.** A sound ends when the actor playing it dies, and when another sound cuts it off with `tile:tile.modifier->modifier.immediately`. It plays to its end when the brain goes to another page, and when you save a new brain for the actor.
- If the sound is a value that is **nothing**, which means there is no value at all, such as a variable holding nothing, play sound does not act on that frame: it does not play hello. `concept:nothing` has the details.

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
          "comment": "Plays scared meanwhile. The rule above does not wait, so the actor keeps moving."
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

```assistant
- Without until done the action finishes on the think it starts, so a move in the same rule tree keeps steering on every think while the sound lasts.
- One sound per creature at a time. A call made while one lasts is dropped, not queued, and finishes at once, with until done too. With immediately it cuts off the sound that is playing instead, unless that one was started with immediately itself. When none is playing, the first call carried out in rule order gets the turn, so rule order is priority.
- A rule that fires on every think repeats its sound without a pause and starves the sounds of the rules below it that have no immediately. Use once for a sound that marks an event, with immediately where another sound may be playing.
```

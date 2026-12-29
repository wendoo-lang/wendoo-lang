```brain noframe when
{ "tile": "${tileId}" }
```

# Hear

Returns true while another actor is playing a sound, and false when none is. The nearest actor playing one becomes the rule's target.

---

Place `tile:tile.sensor->sensor.hear` first on the **WHEN** side of a rule, followed by the sound to listen for and any modifiers.

## Output

True or false. It stays true for as long as the sound plays, so a rule that moves toward the sound keeps moving. To act one time for each sound, place `tile:tile.shaper->once` at the end of the WHEN side.

When it returns true, the actor playing the sound becomes the rule's **target**: `tile:tile.literal->struct:<ActorRef>->it` stands for that actor, and actions such as `tile:tile.actuator->actuator.move` and `tile:tile.actuator->actuator.shoot` act on it.

## What an Actor Can Hear

- Sounds up to 600 pixels away, from every side, even through obstacles.
- Never its own sound.
- Every actor can hear, plants included.

## Parameters and Modifiers

| Tile                                                | Description                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| (anonymous)                                         | The sound to listen for, or a variable that holds one.                          |
| `tile:tile.modifier->modifier.actor_kind.carnivore` | Only sounds that carnivores play.                                               |
| `tile:tile.modifier->modifier.actor_kind.herbivore` | Only sounds that herbivores play.                                               |
| `tile:tile.modifier->modifier.actor_kind.plant`     | Only sounds that plants play.                                                   |
| `tile:tile.modifier->modifier.distance.nearby`      | Only sounds within 100 pixels. Place two or three for a shorter distance.       |
| `tile:tile.modifier->modifier.distance.faraway`     | Only sounds at least 300 pixels away. Place two or three for a longer distance. |

All are optional. With none of them, every sound counts.

Hear does not tell which sound it heard. To act differently on different sounds, write one rule for each.

If the sound is **nothing**, which means there is no value at all, the rule does not fire. `concept:nothing` has the details.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->scared",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "While a herbivore plays scared, moves away from it."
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
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->yum",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "While an actor within 100 pixels plays yum, moves quickly toward it."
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
        "tile.sensor->sensor.hear",
        "tile.literal->struct:<Sound>->hello",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->laugh"
      ],
      "children": [],
      "comment": "Answers each hello with one laugh."
    }
  ],
  "catalog": []
}
```

Take care when an actor answers a sound with the same sound. Actors of one kind run the same brain, so they can keep answering each other without end. Place `tile:tile.shaper->once` at the end of the **WHEN** side to prevent it.

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.distance.faraway`
`tile:tile.literal->struct:<ActorRef>->it`
`tile:tile.var.factory->struct:<Sound>`
`concept:rule-evaluation`

```assistant
- True for the whole length of the sound, 0.188 to 1.2 seconds, not on one think. Steer with it as it is; add once for a single answer.
- It needs no line of sight and has no side filter: a creature hears behind itself and through obstacles, which see cannot do.
- Every creature of a kind runs the same brain, so a rule that hears a sound and plays that same sound makes the kind answer itself for ever unless once is placed.
```

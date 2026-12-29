```brain noframe when
{ "tile": "${tileId}" }
```

# Hear

Returns true while another actor is playing a sound that its modifiers allow, and false when none is. When it returns true, the nearest actor playing such a sound becomes the rule's target.

---

Place `tile:tile.sensor->sensor.hear` at the start of the **WHEN** side of a rule, with the sound and its modifiers directly after it. It can go nowhere else: the editor reports it as a problem anywhere but the first place on a WHEN side. It can be the first tile of a child rule's WHEN side. A condition can follow it, joined with `tile:tile.op->and` or `tile:tile.op->or`, and so can a shaper such as `tile:tile.shaper->once`.

## Output

True or false.

- True on every frame on which another actor within reach is playing a sound that counts. It stays true for as long as the sound plays, so a rule that moves toward the sound keeps moving. A sound is heard from the frame after the one it starts on. When an actor cuts off its own sound with `tile:tile.modifier->modifier.immediately`, the old sound is heard up to the frame on which it is cut off, and the new one from the next frame. When an actor dies, its sound is no longer heard.
- False on every other frame.

To act one time for a sound, and not on every frame it lasts, place `tile:tile.shaper->once` at the end of the WHEN side. Sounds of different actors that overlap keep hear true without a break, and so does a sound that cuts off another, so once counts them as one. When an actor starts a sound after its last one has ended, there is at least one frame between them on which neither is heard, so once counts them as two.

When it returns true, it also sets the rule's **target**: the actor playing the sound, or the nearest of them when several are. The **DO** side receives true. The target is what `tile:tile.literal->struct:<ActorRef>->it` stands for, in the rule and in its child rules, and what `tile:tile.actuator->actuator.move`, `tile:tile.actuator->actuator.turn`, `tile:tile.actuator->actuator.eat` and `tile:tile.actuator->actuator.shoot` act on when no actor is placed after them.

When it returns false, the rule has no target: `it` is **nothing**, and those actions, with no actor placed after them, act as they do with no target.

## What an Actor Can Hear

- **Reach.** An actor hears sounds up to 600 pixels away, measured from its center to the center of the actor playing the sound. The world is 1024 pixels wide and 768 pixels tall.
- **All around.** It hears sounds from every side, also from behind, where a carnivore or a herbivore does not see.
- **Through obstacles.** Obstacles do not block sound, so an actor can hear one that it cannot see.
- **Not itself.** An actor never hears its own sound.

Every actor can hear, plants included.

## Parameters and Modifiers

| Tile                                                | Description                                                                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| (anonymous)                                         | The sound to listen for, a `Sound`: a sound tile such as `tile:tile.literal->struct:<Sound>->scared`, or a variable that holds a sound. Optional. Default: every sound counts. |
| `tile:tile.modifier->modifier.actor_kind.carnivore` | Only sounds that carnivores play count.                                                                                                                                        |
| `tile:tile.modifier->modifier.actor_kind.herbivore` | Only sounds that herbivores play count.                                                                                                                                        |
| `tile:tile.modifier->modifier.actor_kind.plant`     | Only sounds that plants play count.                                                                                                                                            |
| `tile:tile.modifier->modifier.distance.nearby`      | Only sounds within 100 pixels count. Up to three can be placed: with two, only sounds within 70.7 pixels count, and with three, within 57.7 pixels.                            |
| `tile:tile.modifier->modifier.distance.faraway`     | Only sounds at least 300 pixels away count. Up to three can be placed: with two, at least 424.3 pixels, and with three, at least 519.6 pixels.                                 |

- At most one sound and at most one of carnivore, herbivore and plant can be placed. With none of the three, sounds of every kind of actor count.
- With no distance modifier, every sound up to 600 pixels away counts. Nearby and far away cannot both be placed.
- The editor reports a second sound, a second one of the three kinds, a fourth nearby or far away, and nearby and far away together as a problem.
- The sound and the modifiers can be placed in any order.

Hear returns only true or false, not which sound it heard. To act differently on different sounds, write one rule for each sound.

If the sound is a value that is **nothing**, which means there is no value at all, such as a variable holding nothing, hear does not find anything, and the rule does not fire. `concept:nothing` has the details.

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
      "comment": "While a herbivore plays scared, moves away from it, even with an obstacle in between."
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

Take care when an actor answers a sound with the same sound. Actors of one kind run the same brain, so each answer is heard and answered in turn. Without once, a rule that answers hello with hello keeps them going without end.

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

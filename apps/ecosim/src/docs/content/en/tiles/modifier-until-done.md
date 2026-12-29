```brain noframe do
{
  "tileId": "tile.modifier->modifier.until_done",
  "catalog": []
}
```

# Until Done

Makes the rule of `play sound` wait until the sound has ended.

---

Place `tile:tile.modifier->modifier.until_done` after `tile:tile.actuator->actuator.play_sound`. No other built-in tile takes it. Without it, the sound plays on by itself and the rule goes on at once.

## What Waits

- **The rule itself.** It is not evaluated again until the sound has ended. A timer such as `tile:tile.sensor->sensor.timeout` on its WHEN side starts its time over after that.
- **Its child rules.** They are evaluated once the sound has ended.
- **The rule above it,** when it is a child rule: a rule is not evaluated again until all its child rules have finished.
- **A THEN rule below it.** It is evaluated once the sound has ended.
- **ELSE rules below it.** The waiting rule counts as fired, so they are not evaluated.

All other rules of the page are evaluated on every frame as usual.

## Waiting and Moving

A move acts only on the frames its rule fires. So a move in the same group of rules as a waiting sound, above or under it, does not act while the sound plays, and the actor stops steering:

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
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->scared",
            "tile.modifier->modifier.until_done"
          ],
          "children": [],
          "comment": "Plays scared. The rule above does not fire again until it has ended."
        }
      ],
      "comment": "Moves away on one frame, then waits for its child rule."
    }
  ],
  "catalog": []
}
```

This creature hardly gets away. Leave out until done here, and it moves on every frame while scared plays. Or keep it, and put the move in a rule of its own.

## One Sound After Another

An actor plays one sound at a time, and a sound it starts while another is playing is dropped. With until done, a THEN rule starts its sound when the first has ended:

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.shaper->once"
      ],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->ouch",
        "tile.modifier->modifier.until_done"
      ],
      "children": [],
      "comment": "When it touches a carnivore, plays ouch and waits until it has ended."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->sad",
        "tile.modifier->modifier.until_done"
      ],
      "children": [],
      "comment": "Then plays sad and waits."
    },
    {
      "version": 1,
      "trigger": "then",
      "when": [],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->goodbye"
      ],
      "children": [],
      "comment": "Then plays goodbye."
    }
  ],
  "catalog": []
}
```

If the actor is already playing a sound, the new one is dropped, and until done does not wait: the rule goes on at once.

## See Also

`tile:tile.actuator->actuator.play_sound`
`concept:sequencing`
`concept:trigger-modes`
`concept:rule-evaluation`

```assistant
- Use it only to put something after a sound. In a rule tree with a move it stops the steering for as long as the sound lasts, whether the move is the parent or the child.
- A call dropped because another sound is playing finishes at once, with until done too.
```

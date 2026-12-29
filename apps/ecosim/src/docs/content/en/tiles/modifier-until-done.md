```brain noframe do
{
  "tileId": "tile.modifier->modifier.until_done",
  "catalog": []
}
```

# Until Done

Makes the rule wait until its action has finished.

---

Some actions take time, and a rule goes on without waiting for them. With until done, the rule waits until the action has finished.

Place `tile:tile.modifier->modifier.until_done` on the **DO** side of a rule, after an action that takes it. `tile:tile.actuator->actuator.play_sound` does.

## What Waits

While the rule waits, so does everything tied to it: its child rules, the rule it is a child of, and the THEN and ELSE rules below it. All other rules run as usual.

## Waiting and Moving

A move in the same group of rules waits too, so the actor stops steering until the sound has ended:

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
          "comment": "Plays scared and waits until it has ended."
        }
      ],
      "comment": "Moves away on one frame, then waits for its child rule."
    }
  ],
  "catalog": []
}
```

This creature hardly gets away. Leave out until done, or put the move in a rule of its own.

## One Sound After Another

With until done, a THEN rule starts its sound when the first has ended:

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

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.modifier->modifier.immediately`
`concept:sequencing`
`concept:trigger-modes`
`concept:rule-evaluation`

```assistant
- Use it only to put something after the action. In a rule tree with a move it stops the steering for as long as the action lasts, whether the move is the parent or the child.
- A call that is dropped, such as a play sound while another sound is playing, finishes at once, with until done too. A call that is cut off finishes when it is cut off.
```

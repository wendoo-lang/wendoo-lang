```brain noframe do
{
  "tileId": "tile.modifier->modifier.until_done",
  "catalog": []
}
```

# Until Done

Makes the rule wait until its action, such as `play sound`, has finished. The rules tied to it wait too: its child rules, its parent rule, and the THEN and ELSE rules below it.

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

Put a move in a separate rule, not in one that waits. A move that waits stops steering the actor until the sound has ended.

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.modifier->modifier.immediately`
`concept:sequencing`

```assistant
- Use it only to put something after the action. In a rule tree with a move it stops the steering for as long as the action lasts, whether the move is the parent or the child.
- A call that is dropped, such as a play sound while another sound is playing, finishes at once, with until done too. A call that is cut off finishes when it is cut off.
```

```brain noframe do
{
  "tileId": "tile.modifier->modifier.immediately",
  "catalog": []
}
```

# Immediately

Makes an action start now, cutting off what the actor is already doing of the same kind.

---

Place `tile:tile.modifier->modifier.immediately` on the **DO** side of a rule, after an action that takes it. `tile:tile.actuator->actuator.play_sound` does.

Without immediately, a sound started while another is playing is dropped. With it, the new sound cuts off the one that is playing. Only a sound that was itself started with immediately cannot be cut off.

Immediately does not make the rule wait. To wait until the new sound ends, add `tile:tile.modifier->modifier.until_done`.

## Example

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
        "tile.modifier->modifier.immediately"
      ],
      "children": [],
      "comment": "When it touches a carnivore, plays ouch at once, even while soar is playing."
    },
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->soar"
      ],
      "children": [],
      "comment": "Plays soar again and again."
    }
  ],
  "catalog": []
}
```

Without immediately, ouch would almost never be played, because soar is nearly always playing.

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.modifier->modifier.until_done`
`tile:tile.shaper->once`
`concept:rule-evaluation`

```assistant
- Use it for an action that marks an event and must not be lost because a longer or repeating one is under way.
- With play sound it cuts off only a sound started without immediately. One started with it plays to its end, so between two of them the first carried out wins, and rule order is priority.
- A call that is cut off finishes at that moment, so a rule waiting on it with until done goes on.
```

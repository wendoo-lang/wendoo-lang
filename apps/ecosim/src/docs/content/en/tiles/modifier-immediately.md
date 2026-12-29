```brain noframe do
{
  "tileId": "tile.modifier->modifier.immediately",
  "catalog": []
}
```

# Immediately

Makes an action start now, cutting off what the actor is already doing of the same kind.

---

Some actions take time, and one that is under way can keep a new one of the same kind from starting. With immediately, the one under way is cut off, and the new one starts in its place.

Place `tile:tile.modifier->modifier.immediately` on the **DO** side of a rule, after an action that takes it. `tile:tile.actuator->actuator.play_sound` is the action that takes it now. What an action counts as the same kind, and what it does not cut off, is described on the page of that action.

A rule that was waiting for the action that is cut off, because of `tile:tile.modifier->modifier.until_done`, goes on as if that action had finished.

Immediately does not make the rule wait. To wait until the new action has finished, place `tile:tile.modifier->modifier.until_done` as well, before or after it.

## With Play Sound

An actor plays one sound at a time. Without immediately, a sound it starts while another is playing is dropped. With immediately, the sound that is playing stops, and the new one starts on the same frame.

A sound that was started with immediately is never cut off: it plays to its end, and every sound started meanwhile is dropped, with immediately too. So a rule that fires on every frame does not cut off its own sound again and again, and of two rules that both start a sound with immediately on the same frame, the higher one gets it.

A rule with both immediately and until done that fires on every frame cuts off the sound of its own THEN rule, if that rule does not wait for its sound: right after the THEN rule has started it, the first rule fires again. To prevent that, place `tile:tile.shaper->once` at the end of the first rule's **WHEN** side, or place immediately after the THEN rule's sound as well.

If the sound is **nothing**, which means there is no value at all, play sound does not act, and the sound that is playing goes on. `concept:nothing` has the details.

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

Without immediately, ouch would almost never be played: the rule with once fires on one frame only, and on almost every frame soar is already playing.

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

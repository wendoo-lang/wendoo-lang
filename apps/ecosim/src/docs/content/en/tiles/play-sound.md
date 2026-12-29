```brain noframe do
{ "tile": "${tileId}" }
```

# Play Sound

Makes the actor play a sound, which other actors can hear. The rule does not wait for the sound to end, unless you add until done.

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

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Sound` | The sound to play. Optional, defaults to `tile:tile.literal->struct:<Sound>->hello`. |
| `tile:tile.modifier->modifier.until_done` | Modifier | Makes the rule wait until the sound ends. Optional, defaults to not waiting. |
| `tile:tile.modifier->modifier.immediately` | Modifier | Cuts off the sound the actor is already playing. Optional, defaults to dropping the new sound. |

## Good to Know

- An actor plays one sound at a time. A sound started while another is playing is dropped, unless it has `tile:tile.modifier->modifier.immediately`.
- When several rules want to play a sound, the highest one wins. Put the sound that matters most first.
- A rule that keeps firing repeats its sound. Add `tile:tile.shaper->once` to play it one time.

## See Also

`tile:tile.sensor->sensor.hear`
`tile:tile.actuator->actuator.say`
`concept:sequencing`

```assistant
- Without until done the action finishes on the think it starts, so a move in the same rule tree keeps steering on every think while the sound lasts.
- One sound per creature at a time. A call made while one lasts is dropped, not queued, and finishes at once, with until done too. With immediately it cuts off the sound that is playing instead, unless that one was started with immediately itself. When none is playing, the first call carried out in rule order gets the turn, so rule order is priority.
- A rule that fires on every think repeats its sound without a pause and starves the sounds of the rules below it that have no immediately. Use once for a sound that marks an event, with immediately where another sound may be playing.
```

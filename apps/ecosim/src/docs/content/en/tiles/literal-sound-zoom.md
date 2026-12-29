```brain noframe
{ "tile": "${tileId}" }
```

# Zoom

Goes with a fast movement. The sound lasts 0.68 seconds.

---

Use it when a creature starts to run or chases another.

Place `tile:tile.literal->struct:<Sound>->zoom` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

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
        "tile.actuator->actuator.play_sound",
        "tile.literal->struct:<Sound>->zoom"
      ],
      "children": [],
      "comment": "When a herbivore comes into sight, plays zoom one time."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward",
        "tile.modifier->modifier.quickly"
      ],
      "children": [],
      "comment": "While a herbivore is in sight, moves quickly toward the nearest one."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->soar`

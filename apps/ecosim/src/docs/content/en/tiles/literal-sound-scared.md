```brain noframe
{ "tile": "${tileId}" }
```

# Scared

Expresses fear. The sound lasts 0.6 seconds.

---

Use it when danger is close. Others that hear it can run too, even when they do not see the danger.

Place `tile:tile.literal->struct:<Sound>->scared` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

## Example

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

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<Sound>->surprise`
`tile:tile.literal->struct:<Sound>->angry`

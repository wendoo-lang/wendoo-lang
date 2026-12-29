```brain noframe
{ "tile": "${tileId}" }
```

# Pew

Goes with shooting a blip. The sound lasts 0.188 seconds.

---

Use it in a child rule below a rule that shoots, with `tile:tile.out->boolean:<boolean>.shot fired` on the **WHEN** side. It then plays only when a blip was really fired, not on every frame the shooting rule fires.

Place `tile:tile.literal->struct:<Sound>->pew` after `tile:tile.actuator->actuator.play_sound` to play it, or after `tile:tile.sensor->sensor.hear` to listen for it. The length is in seconds of simulation time.

An actor plays one sound at a time, so while another of its sounds is playing, pew is dropped, unless `tile:tile.modifier->modifier.immediately` is placed after it to cut that sound off.

## Example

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
        "tile.actuator->actuator.shoot"
      ],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.out->boolean:<boolean>.shot fired"
          ],
          "do": [
            "tile.actuator->actuator.play_sound",
            "tile.literal->struct:<Sound>->pew"
          ],
          "children": [],
          "comment": "On the frames a blip was put into flight, plays pew."
        }
      ],
      "comment": "When a carnivore is in sight, shoots at the nearest one, up to 2 times per second."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.shoot`
`tile:tile.out->boolean:<boolean>.shot fired`
`tile:tile.actuator->actuator.play_sound`
`tile:tile.modifier->modifier.immediately`
`tile:tile.sensor->sensor.hear`

```brain noframe when
{ "tile": "${tileId}" }
```

# Hear

Returns true while another actor is playing a sound. The nearest actor playing one becomes the rule's target.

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

## Parameters and Modifiers

All of them are optional. Without any, every sound from another actor counts.

| Tile | Description |
| --- | --- |
| (anonymous) | The sound to listen for |
| `tile:tile.modifier->modifier.actor_kind.carnivore` `tile:tile.modifier->modifier.actor_kind.herbivore` `tile:tile.modifier->modifier.actor_kind.plant` | Only sounds from actors of that kind |
| `tile:tile.modifier->modifier.distance.nearby` | Only sounds within 100 pixels |
| `tile:tile.modifier->modifier.distance.faraway` | Only sounds at least 300 pixels away |

## Good to Know

- An actor hears up to 600 pixels away, on every side and through obstacles. It never hears itself.
- It stays true for as long as the sound plays. Add `tile:tile.shaper->once` to act one time for each sound.
- `tile:tile.out->struct:<Sound>.heard sound` returns the sound it hears.
- Actors of one kind share a brain. If they answer a sound with the same sound, they can go on forever, unless you add `tile:tile.shaper->once`.

## See Also

`tile:tile.actuator->actuator.play_sound`
`tile:tile.sensor->sensor.see`
`tile:tile.literal->struct:<ActorRef>->it`

```assistant
- True for the whole length of the sound, 0.188 to 1.2 seconds, not on one think. Steer with it as it is; add once for a single answer.
- It needs no line of sight and has no side filter: a creature hears behind itself and through obstacles, which see cannot do.
- Every creature of a kind runs the same brain, so a rule that hears a sound and plays that same sound makes the kind answer itself for ever unless once is placed.
```

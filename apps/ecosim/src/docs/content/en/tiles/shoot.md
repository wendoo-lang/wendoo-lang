```brain noframe do
{ "tile": "${tileId}" }
```

# Shoot

Fires a blip, a small projectile, at the target, or straight ahead when there is no target, at most 2 times per second unless a rate is placed after it. Each blip costs the actor 5 energy and takes 10 energy from the first actor it hits.

---

Place `tile:tile.actuator->actuator.shoot` on the **DO** side of a rule, with the actor to shoot at directly after it, or with no actor after it, to shoot at the rule's target. The rate goes after that.

## Parameters

| Parameter                             | Type     | Description                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (anonymous)                           | `Actor`  | The actor, obstacle or wall to shoot at. Optional. Default: the rule's target, the actor, obstacle or wall that `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear` found on the rule's **WHEN** side or on the WHEN side of a rule above it. With no target, the blip goes straight ahead, the way the actor faces. |
| `tile:tile.parameter->parameter.rate` | `Number` | The most shots per second this tile fires. Optional. Default: `2`. A number above 5 counts as 5. With 0 or less, it does not fire, and starts no wait: on a later frame with a rate above 0, it fires again.                                                                                                                                                        |

`tile:tile.literal->struct:<ActorRef>->it` stands for the rule's target, so placing it after shoot is the same as placing no actor. `tile:tile.actuator->actuator.move` describes the rule's target in full.

## Output

Each time it is evaluated, shoot sets `tile:tile.out->boolean:<boolean>.shot fired`, a true/false value that the child rules below the shooting rule can read. It is true when this shoot put a blip into flight on that frame, and false when it did not. The page for `tile:tile.out->boolean:<boolean>.shot fired` lists every case where it is false. The second example below uses it.

## Behavior

- **The rate.** After it fires, the same shoot tile does not fire again until 1 divided by the rate seconds of simulation time have passed: half a second at the default rate of 2, and a fifth of a second at the highest rate of 5. On frames where its rule fires in between, it fires no blip. Each placed shoot tile keeps its own wait, also when the brain goes to another page.
- **The cost.** Each blip costs the actor 5 energy, taken on the frame the blip goes into flight. An actor with less than 5 energy does not fire. A frame on which shoot puts no blip into flight costs nothing and starts no wait. An actor whose energy reaches 0 dies.
- **The direction.** The blip goes toward where the target is on the frame it fires; it does not aim ahead of a target that is moving. At an obstacle or a wall, it goes toward the point of the surface that is nearest to the actor's center. It starts 16 pixels from the actor's center, on the way it goes.
- **The blip.** A blip travels in a straight line at 360 pixels per second of simulation time. It disappears when it hits an actor other than the one that fired it, a wall or an obstacle, or after 3 seconds.
- **A hit.** The first actor a blip hits loses 10 energy. That can be any actor but the one that fired it: one of the same kind included, and a plant included.
- **Kickback.** Each shot pushes the actor a little backward, opposite the way the blip goes.
- **Shooting at itself.** With `tile:tile.literal->struct:<ActorRef>->me` placed after it, shoot puts no blip into flight and costs nothing. The same holds for any target whose center is less than 1 pixel from the actor's.
- If the actor placed after shoot, or the rate, is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, shoot does not act on that frame. `concept:nothing` has the details.
- Every actor can shoot, plants included.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.carnivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.shoot",
        "tile.parameter->parameter.rate",
        "tile.literal->number:<number>->3"
      ],
      "children": [],
      "comment": "When a carnivore is within 100 pixels, shoots at the nearest one, up to 3 times per second."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "default"
    }
  ]
}
```

To hear each shot, play `tile:tile.literal->struct:<Sound>->pew` in a child rule. It plays only for the shots that really went out:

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

`tile:tile.out->boolean:<boolean>.shot fired`
`tile:tile.literal->struct:<Sound>->pew`
`tile:tile.parameter->parameter.rate`
`tile:tile.sensor->sensor.see`
`tile:tile.actuator->actuator.turn`

```brain noframe do
{ "tile": "${tileId}" }
```

# Eat

Takes a bite of the target when it is within reach, 10 pixels or less from the edge of the actor's body: up to 30 energy moves from the target to the actor. A carnivore can eat only herbivores and a herbivore only plants, and after a bite the same eat tile waits 1 second before it can bite again.

---

Place `tile:tile.actuator->actuator.eat` on the **DO** side of a rule, with the actor to eat directly after it, or with no actor after it, to eat the rule's target.

## Parameters

| Parameter   | Type    | Description                                                                                                                                                                                                                                                                      |
| ----------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (anonymous) | `Actor` | The actor to take a bite of. Optional. Default: the rule's target, the actor, obstacle or wall that `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear` found on the rule's **WHEN** side or on the WHEN side of a rule above it. |

`tile:tile.literal->struct:<ActorRef>->it` stands for the rule's target, so placing it after eat is the same as placing no actor. `tile:tile.actuator->actuator.move` describes the rule's target in full.

## Who Eats Whom

| Actor     | Can eat           |
| --------- | ----------------- |
| Carnivore | Herbivores        |
| Herbivore | Plants            |
| Plant     | No actor: on a plant, eat has no effect. |

No actor can eat an actor of its own kind, and no actor can eat a carnivore, an obstacle or a wall.

## Behavior

- **A bite.** On a frame where it fires and can take a bite, eat takes 30 energy from the target, or all the target has when it has less than 30, and adds the same amount to the actor. An actor's energy is at most 100: energy the actor takes beyond 100 is lost.
- **The wait.** After a bite, the same eat tile does not take another bite until 1 second of simulation time has passed. On frames where its rule fires in between, it has no effect. Each placed eat tile keeps its own wait, also when the brain goes to another page.
- **Distance.** Eat reaches 10 pixels: it takes a bite only when the gap between the two bodies, edge to edge, is 10 pixels or less. Touching counts. Each body is a circle: a carnivore's reaches 14.25 pixels from its center to its edge, a herbivore's 15 and a plant's 7.5, so a carnivore reaches a herbivore whose center is up to 39.25 pixels from its own, and a herbivore reaches a plant up to 32.5 pixels away. A target farther than that is out of reach, even one `tile:tile.sensor->sensor.see` finds. To bite what the actor touches, use `tile:tile.sensor->sensor.bump` on the WHEN side; to chase what the actor sees and bite it once it is in reach, combine the two as the second example below does.
- **A target that cannot be eaten.** When there is no target, the target is out of reach, or the target is not of a kind the actor can eat, eat has no effect, and its wait does not start.
- **A target that is nothing.** If the actor placed after eat is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, eat does not act. `concept:nothing` has the details.
- **Energy reaching 0.** An actor whose energy reaches 0 dies at the end of that frame. Every carnivore loses 4 energy per second and every herbivore 1 energy per second, so they need to eat to stay alive; a plant gains 2 energy per second.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.eat"
      ],
      "children": [],
      "comment": "While touching a plant, takes a bite of it, at most once a second."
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
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [
        {
          "version": 1,
          "when": [
            "tile.sensor->sensor.bump",
            "tile.modifier->modifier.actor_kind.herbivore"
          ],
          "do": [
            "tile.actuator->actuator.eat"
          ],
          "children": [],
          "comment": "While touching a herbivore, takes a bite of the one it touches."
        }
      ],
      "comment": "When a herbivore is in sight, moves toward the nearest one."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.see`
`tile:tile.modifier->modifier.actor_kind.plant`
`tile:tile.modifier->modifier.actor_kind.herbivore`
`tile:tile.modifier->modifier.actor_kind.carnivore`

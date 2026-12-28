# Default Wandering

A rule that keeps an actor moving around the world when no other rule moves it. Two ways to write it: as a rule that fires on every frame and counts less than the other moves, or as an **ELSE** rule that fires only when the rule above it does not.

## Wandering on Every Frame

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame, wanders, at the default priority of 0.5."
    }
  ],
  "catalog": []
}
```

With an empty **WHEN** side, the rule fires on every frame. `tile:tile.actuator->actuator.move` with `tile:tile.modifier->modifier.movement.wander` chooses a place in the world at random, at least 40 pixels from the edges and clear of the obstacles (the gray rectangles), and moves toward it, turning as it goes, and steering away from walls and obstacles within 60 pixels. Every 2 to 7 seconds of simulation time, chosen at random each time, it chooses a new place, whether or not the actor got there. A carnivore wanders at up to 147 pixels per second and a herbivore at up to 303. A plant cannot move, so on a plant the rule has no effect.

The place on the page where this rule stands does not matter. Every rule is evaluated on every frame, and the moves of all the rules that fire on a frame are combined into one movement, each counting in proportion to the square of its priority, as `tile:tile.parameter->parameter.priority` describes. This rule has the default priority of 0.5. Give the moves that matter more a higher priority, such as 5, which counts 100 times as much, and the wandering hardly changes the actor's course while one of them fires. Its steering away from walls and obstacles then counts just as little, so the actor can run into them. While no other move fires, the wandering is the actor's only move.

## Wandering Only When the Rule Above Does Not Fire

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.plant"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a plant is in sight, moves toward the nearest one."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame the rule above does not fire, wanders."
    }
  ],
  "catalog": []
}
```

An **ELSE** rule is evaluated only on the frames where the rule directly above it did not fire. Here the actor moves toward a plant on the frames it sees one, and wanders on all other frames; the two moves never act on the same frame, so neither needs a priority. Here the order does matter: the ELSE rule must stand directly below the rule it depends on. `concept:trigger-modes` has the details.

While the rule above fires, the wandering is not evaluated, so nothing steers the actor away from walls and obstacles. Its place stays chosen, and when it is evaluated again after its 2 to 7 seconds have passed, it chooses a new place.

## Energy

Moving costs energy, in proportion to how hard the actor pushes forward: at full push, 1 energy per second for a carnivore and 2.5 for a herbivore, on top of the energy each loses at all times (4 per second for a carnivore, 1 for a herbivore). An actor that wanders on every frame spends that energy for as long as it lives.

## Variations

- **Wander slowly.** Place `tile:tile.modifier->modifier.slowly` after wander. One slowly halves how hard the actor pushes and what that costs: a herbivore then wanders at up to 167 pixels per second.
- **Wander only sometimes.** Put a condition on the WHEN side, such as the actor's `tile:tile.accessor->struct:<ActorRef>->energy pct` above a number, so that the actor wanders only while it has energy to spare.

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.modifier->modifier.movement.wander`
`tile:tile.parameter->parameter.priority`
`concept:trigger-modes`
`concept:rule-evaluation`

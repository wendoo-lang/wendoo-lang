# Hunt and Eat

Three rules for a carnivore: it chases the nearest herbivore it sees, bites a herbivore it touches, and wanders while it sees none. A herbivore can forage for plants with the same rules.

## Rules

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
        "tile.modifier->modifier.movement.toward",
        "tile.modifier->modifier.quickly",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "When a herbivore is in sight, moves quickly toward the nearest one, at priority 5."
    },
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
      "comment": "While touching a herbivore, takes a bite of it, at most once a second."
    },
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
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->5",
      "valueType": "number:<number>",
      "value": 5,
      "valueLabel": "5",
      "displayFormat": "default"
    }
  ]
}
```

## What Each Rule Does

1. **Chasing.** The rule fires on every frame on which `tile:tile.sensor->sensor.see` finds a herbivore, up to 600 pixels away and not hidden behind an obstacle. The carnivore turns toward the nearest herbivore it sees and moves forward quickly. The herbivore's position is read on every frame, so the carnivore follows it as it moves. When an obstacle hides that herbivore, the carnivore turns to the nearest one it still sees, or only wanders when it sees none.
2. **Biting.** The rule fires on every frame on which the carnivore touches a herbivore. `tile:tile.actuator->actuator.eat`, with no actor placed after it, bites the rule's target, the herbivore it touches: up to 30 energy moves from the herbivore to the carnivore. The same eat tile then waits 1 second before it bites again, so while the two stay touching, the carnivore takes one bite a second.
3. **Wandering.** With an empty **WHEN** side, the rule fires on every frame. The carnivore moves toward a place in the world chosen at random, and chooses a new place every 2 to 7 seconds. On the way, it steers away from walls and obstacles that are close.

## Why the Order Does Not Matter

All three rules are evaluated on every frame, and any number of them can fire on the same frame. Biting does not stop the chase: on a frame where the carnivore sees and touches a herbivore, the first two rules both fire, and the carnivore keeps pushing toward the herbivore while it bites. The order of the three rules could be changed without changing what the carnivore does.

What decides between chasing and wandering is the priority. The moves of every rule that fires on a frame are combined into one movement, each counting in proportion to the square of its priority, as `tile:tile.parameter->parameter.priority` describes. With priority 5, the chase counts 100 times as much as the wandering, at the default priority of 0.5, so the carnivore heads almost straight for the herbivore. With the default priority on both, each would count the same: the carnivore's turning and its push forward would each be the average of chasing and wandering, and when the place it wanders toward lies the other way, the two can cancel out.

## Why Bump and Not See for Eating

`tile:tile.actuator->actuator.eat` bites only a target within reach: one whose body is 10 pixels or less from the edge of the carnivore's body. `tile:tile.sensor->sensor.see` finds the nearest herbivore in sight, up to 600 pixels away, so with see on the WHEN side, eat would have no effect on every frame on which that herbivore is farther than 10 pixels, and would bite on the frames on which it is within reach. `tile:tile.sensor->sensor.bump` makes the target a herbivore the carnivore is touching, which is always within reach, so the rule reads as what it does: bite the herbivore it touches.

## Energy and Speed

A carnivore loses 4 energy per second at all times, and moving forward quickly at full push costs it 1.5 energy per second more. A bite adds up to 30 energy to it, and its energy is at most 100. A carnivore moves at 166 pixels per second with one quickly, and a herbivore at 303 pixels per second with none, so a carnivore catches a herbivore that stands still or comes toward it, and does not catch one that keeps moving straight away from it, unless a wall or an obstacle stops the herbivore.

## Variations

- **Foraging.** For a herbivore, replace both `tile:tile.modifier->modifier.actor_kind.herbivore` tiles with `tile:tile.modifier->modifier.actor_kind.plant`. A plant does not move, so the herbivore reaches it.
- **Chase only what is close.** Place `tile:tile.modifier->modifier.distance.nearby` after the herbivore tile of the first rule, and the carnivore chases only a herbivore within 100 pixels.
- **Chase only what is ahead.** Place `tile:tile.modifier->modifier.sight_side.front` after the herbivore tile of the first rule, and the carnivore chases the nearest herbivore in front of it, and does not turn back for one at its side.
- **Chase faster.** Place a second or third quickly: 184 or 203 pixels per second, at a higher energy cost.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.actuator->actuator.move`
`tile:tile.actuator->actuator.eat`
`tile:tile.parameter->parameter.priority`
`tile:tile.modifier->modifier.actor_kind.herbivore`
`tile:tile.modifier->modifier.movement.toward`
`tile:tile.modifier->modifier.quickly`

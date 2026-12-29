# Flee from Predators

Three rules for a herbivore: it runs from a carnivore that comes close, and wanders the rest of the time.

## Rules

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
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "When a carnivore in sight is within 100 pixels, moves quickly away from it, at priority 5."
    },
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.actor_kind.carnivore"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom",
        "tile.modifier->modifier.quickly",
        "tile.parameter->parameter.priority",
        "tile.literal->number:<number>->5"
      ],
      "children": [],
      "comment": "While touching a carnivore, moves quickly away from it, at priority 5."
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

1. **Running from a carnivore in sight.** The rule fires on every frame on which `tile:tile.sensor->sensor.see` finds a carnivore within 100 pixels. The herbivore turns away and moves forward quickly. When it sees one carnivore within 100 pixels, it moves away from that carnivore; when it sees two or more within 100 pixels, it moves away from the point midway between the two nearest. The rule fires only while the carnivore is in sight: once the herbivore has turned so far away that the carnivore is in the 126 degrees behind it, `tile:tile.sensor->sensor.see` returns false and the rule stops firing, until the carnivore is in sight again. The same happens while an obstacle hides the carnivore.
2. **Running from a carnivore it touches.** A herbivore does not see the 126 degrees behind it, so a carnivore that comes from behind is not seen. This rule fires on every frame on which the herbivore touches a carnivore, wherever the carnivore is, and moves it quickly away from the one it touches.
3. **Wandering.** With an empty **WHEN** side, the rule fires on every frame. The herbivore moves toward a place in the world chosen at random, and chooses a new place every 2 to 7 seconds. On the way, it steers away from walls and obstacles that are close.

## Why the Priorities, Not the Order

All three rules are evaluated on every frame, and any number of them can fire on the same frame. The order of the rules on the page does not decide which move is used: the moves of every rule that fires on a frame are combined into one movement, each counting in proportion to the square of its priority, as `tile:tile.parameter->parameter.priority` describes.

So while a carnivore is close, the herbivore both flees and wanders. With priority 5, each fleeing move counts 100 times as much as the wandering, at the default priority of 0.5, and the herbivore runs almost straight away. Without the priority, the two would count the same: the herbivore's turning and its push forward would each be the average of fleeing and wandering, and when the place it wanders toward lies the other way, the two can cancel out, so that it does not turn away at all. The order of the three rules could be changed without changing what the herbivore does.

## How Fast It Runs

A herbivore moves at 303 pixels per second with no speed modifier, and 320 with one `tile:tile.modifier->modifier.quickly`. A carnivore moves at 147 pixels per second, and at most 203 with three quickly. A herbivore that moves straight away from a carnivore gets away from it, unless a wall or an obstacle stops it. While a fleeing rule fires, its move does not steer clear of them, and the wandering, which does, counts too little to help. The page for `tile:tile.actuator->actuator.move` describes how to keep clear of them.

Running costs energy: a herbivore moving forward quickly at full push spends 3.75 energy per second, on top of the 1 energy per second it loses at all times. That is one reason to flee only from a carnivore that is close.

## Variations

- **Flee sooner or later.** Remove `tile:tile.modifier->modifier.distance.nearby` to flee from every carnivore in sight, up to 600 pixels away, or place a second or third nearby to flee only within 70.7 or 57.7 pixels.
- **Warn the herd.** Place a child rule under the first rule, with an empty **WHEN** side and `tile:tile.actuator->actuator.play_sound` with `tile:tile.literal->struct:<Sound>->scared` on the **DO** side. Then add a rule with `tile:tile.sensor->sensor.hear`, scared and herbivore that moves away from the sound, at priority 5. Herbivores that do not see the carnivore run too.
- **Flee faster.** Place a second or third quickly: 337 or 353 pixels per second, at a higher energy cost.
- **A flee page.** For a set of escape rules of their own, put them on a page of their own and go to it with `tile:tile.actuator->switch-page` when a carnivore comes close. `concept:pages` has the details.

## See Also

`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`
`tile:tile.actuator->actuator.move`
`tile:tile.parameter->parameter.priority`
`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.movement.awayfrom`
`tile:tile.modifier->modifier.quickly`

```brain noframe do
{ "tile": "${tileId}" }
```

# Move

Moves the actor on each frame its rule fires: straight ahead, toward or away from a target, away from a target that comes close, or toward random places. Its modifiers set the direction and the speed, and its priority sets how much it counts when other moves and turns act on the same frame.

---

Place `tile:tile.actuator->actuator.move` on the **DO** side of a rule, with its modifiers and parameters after it. A plant cannot move: on a plant, `tile:tile.actuator->actuator.move` has no effect.

## Modifiers

| Modifier                                         | Description                                                                                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.modifier->modifier.movement.forward`  | Moves straight ahead, the way the actor faces, without turning. Move does the same with no direction modifier.                                                                                        |
| `tile:tile.modifier->modifier.movement.toward`   | Turns toward the target and moves forward at the same time.                                                                                                                                           |
| `tile:tile.modifier->modifier.movement.awayfrom` | Turns away from the target and moves forward at the same time.                                                                                                                                        |
| `tile:tile.modifier->modifier.movement.avoid`    | Turns away from the target while the target is within 120 pixels, and has no effect while it is farther away. Within 40 pixels, it also moves forward, harder the more it faces away from the target. |
| `tile:tile.modifier->modifier.movement.wander`   | Moves toward a place in the world chosen at random, steering away from walls and obstacles that are close, and chooses a new place every 2 to 7 seconds.                                              |
| `tile:tile.modifier->modifier.quickly`           | Moves and turns faster. Up to three can be placed. See "Speed" below.                                                                                                                                 |
| `tile:tile.modifier->modifier.slowly`            | Moves and turns slower. Up to three can be placed. See "Speed" below.                                                                                                                                 |

- At most one of forward, toward, away from, avoid and wander can be placed. With none, the actor moves forward.
- Quickly and slowly cannot both be placed.
- The editor reports a second direction modifier, a fourth quickly or slowly, and quickly and slowly together as a problem.

## Parameters

| Parameter                                 | Type     | Description                                                                                                                                                                                  |
| ----------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (anonymous)                               | `Actor`  | The actor, obstacle or wall to move toward, away from, or avoid, placed directly after toward, away from or avoid. Optional. Default: the rule's target, described under "The Target" below. |
| `tile:tile.parameter->parameter.priority` | `Number` | How much this move counts when other moves and turns act on the same frame, described under "Priority" below. Optional. Default: `0.5`.                                                      |

An actor can be placed only after toward, away from or avoid. After forward, after wander, or with no direction modifier, the editor reports it as a problem.

## Speed

Speeds are in pixels per second of simulation time, measured while the actor moves straight ahead. At a **Time Scale** of 1.0x, a second of simulation time is one second.

| Speed modifiers | Carnivore | Herbivore |
| --------------- | --------- | --------- |
| None            | 147       | 303       |
| Quickly         | 166       | 320       |
| Quickly x2      | 184       | 337       |
| Quickly x3      | 203       | 353       |
| Slowly          | 129       | 167       |
| Slowly x2       | 123       | 111       |
| Slowly x3       | 115       | 83        |

Each quickly or slowly multiplies how hard the actor pushes itself forward, and how fast it turns while it moves: one, two and three quickly multiply them by 1.5, 2 and 2.5, and one, two and three slowly by 1/2, 1/3 and 1/4. The speeds do not grow in the same proportion, because each kind of actor has a top speed that quickly pushes it only a little past.

An actor takes a moment to speed up when its move starts to fire, and slows to a stop once no move fires.

## The Target

Toward, away from and avoid act on a target. With an actor placed after the modifier, that actor is the target. An obstacle or a wall can be the target too, placed there as `it` or in an actor variable. With none placed, the target is the rule's target:

- the actor, obstacle or wall that `tile:tile.sensor->sensor.see` on the rule's **WHEN** side found: the nearest one that its modifiers allowed;
- the actor, obstacle or wall that `tile:tile.sensor->sensor.bump` on the rule's WHEN side is touching;
- the actor playing the sound that `tile:tile.sensor->sensor.hear` on the rule's WHEN side heard: the nearest one that its modifiers allowed;
- in a child rule whose WHEN side holds none of them, the target of its parent rule, or of the nearest rule above it that has one.

In a rule with no `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear` on its WHEN side or above it, there is no target, and move with toward, away from or avoid has no effect. On a frame where the see, bump or hear that sets the rule's target returns false, there is no target either, even if the sensor found something on the frame before; that matters in a rule that fires while its sensor returns false, such as one whose WHEN side is `tile:tile.op->not` followed by see. `tile:tile.literal->struct:<ActorRef>->it`, placed after the modifier, stands for the rule's target; the editor reports it as a problem in a rule with no target.

**Away from with `see` or `hear` and no actor placed** moves away from the point midway between the two nearest actors, obstacles or walls that the sensor found, of those that its modifiers allowed, or from the one it found when it found only one. With `tile:tile.sensor->sensor.bump`, or with an actor placed after it, including `tile:tile.literal->struct:<ActorRef>->it`, it moves away from that one target.

**An obstacle or a wall** is large, so move acts on the point of its surface that is nearest to the actor's center. Toward heads for that point, away from heads straight away from it, and avoid measures its 120 and 40 pixels to it. As the actor moves along an obstacle, that point moves along with it.

The target's position is read on each frame the rule fires, so the actor follows a target that moves.

## How It Steers

- **Toward** and **away from** turn the shorter way round toward the direction they aim for. When that direction is exactly behind the actor, neither way round is shorter, and they turn clockwise. They turn at the actor's full turn speed while that direction is 90 degrees or more to one side, and more slowly as the actor lines up with it. The farther the actor has to turn, the more slowly it moves forward; with the direction it aims for straight behind it, it turns without moving forward.
- **Avoid** turns the actor toward the direction straight away from the target, the same way round as toward and away from, and more strongly the closer the target is: not at all at 120 pixels, and fully at 40 pixels and closer.
- **Wander** chooses a place at least 40 pixels from the edges of the world and clear of the obstacles, and moves toward it as toward does. When the time it chose, from 2 to 7 seconds of simulation time, has passed, it chooses a new place the next time it is evaluated, whether or not the actor got there. Each wander keeps its own place, also when the brain goes to another page.
- **Wander also steers away from walls and obstacles** whose surface is within 60 pixels of the actor's center. The closer the surface, the more this counts against heading for the chosen place: the two count the same at 30 pixels, and the steering away counts more than twice as much when the actor's body touches the surface. Both are part of the one request that wander adds, with wander's own priority and speed.

Wander is the only move that keeps clear of walls and obstacles by itself. Every other move, and every `tile:tile.actuator->actuator.turn`, goes only where it aims, so the actor can run into a wall or an obstacle on its way. To keep clear of them, use `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.bump` with `tile:tile.modifier->modifier.barrier_kind.obstacle` or `tile:tile.modifier->modifier.barrier_kind.wall`, and move away from or avoid.

## Priority

On each frame, every `tile:tile.actuator->actuator.move` and `tile:tile.actuator->actuator.turn` whose rule fires adds a request, and the requests are combined into one movement. No request replaces another. How much each one counts is the square of its priority:

- Priority 1 counts four times as much as the default priority of 0.5, and priority 10 counts 400 times as much.
- The turning, the push forward, and the speed from quickly and slowly are each averaged this way. A move forward and a turn left at the same priority make the actor turn at half its turn speed and push forward half as hard.
- A move with a priority of 0 or less has no effect.

To make one move win over another, set its priority much higher.

## Behavior

- Move acts only on frames its rule fires, and finishes on that frame. To keep the actor moving, its rule has to fire on every frame. A rule waiting for an action with `tile:tile.modifier->modifier.until_done` does not fire meanwhile.
- **Energy.** Moving costs energy, in proportion to how hard the actor pushes forward. Moving straight ahead costs a carnivore 1 energy per second and a herbivore 2.5 energy per second, multiplied by 1.5, 2 or 2.5 for one, two or three quickly, and by 1/2, 1/3 or 1/4 for one, two or three slowly. That is on top of the energy every carnivore loses (4 per second) and every herbivore loses (1 per second) whether it moves or not. An actor whose energy reaches 0 dies.
- If the actor placed after the modifier is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, move does not act on that frame. If the priority is nothing, move does not act either. `concept:nothing` has the details.

## Examples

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
      "when": [],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.wander"
      ],
      "children": [],
      "comment": "On every frame, wanders, at the default priority of 0.5."
    },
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
      "comment": "When a carnivore is within 100 pixels, moves quickly away from it. Priority 5 counts 100 times as much as the wandering."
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

## See Also

`tile:tile.actuator->actuator.turn`
`tile:tile.parameter->parameter.priority`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.sensor->sensor.hear`
`tile:tile.literal->struct:<ActorRef>->it`

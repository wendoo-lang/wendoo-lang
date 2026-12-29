```brain noframe do
{ "tile": "${tileId}" }
```

# Turn

Turns the actor in place on each frame its rule fires: toward or away from a target, to the left or right, or to face north, south, east or west. With no modifier, it turns clockwise.

---

Place `tile:tile.actuator->actuator.turn` on the **DO** side of a rule, with its modifiers and parameters after it. Turning changes the way the actor faces, which is the way `tile:tile.actuator->actuator.move` with forward goes, the way the cone of `tile:tile.sensor->sensor.see` points, and the way `tile:tile.actuator->actuator.shoot` fires when it has no target. A plant cannot turn: on a plant, `tile:tile.actuator->actuator.turn` has no effect.

## Modifiers

| Modifier                                         | Description                                                                                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `tile:tile.modifier->modifier.movement.toward`   | Turns to face the target.                                                                                                           |
| `tile:tile.modifier->modifier.movement.awayfrom` | Turns to face directly away from the target.                                                                                        |
| `tile:tile.modifier->modifier.turn.left`         | Turns counterclockwise at full turn speed.                                                                                          |
| `tile:tile.modifier->modifier.turn.right`        | Turns clockwise at full turn speed. Turn does the same with no direction modifier.                                                 |
| `tile:tile.modifier->modifier.turn.around`       | Turns half a turn from the way the actor faced when its rule started to fire, then keeps facing that way. See "Turn Around" below.   |
| `tile:tile.modifier->modifier.direction.north`   | Turns to face north: up the screen.                                                                                                 |
| `tile:tile.modifier->modifier.direction.south`   | Turns to face south: down the screen.                                                                                               |
| `tile:tile.modifier->modifier.direction.east`    | Turns to face east: to the right of the screen.                                                                                     |
| `tile:tile.modifier->modifier.direction.west`    | Turns to face west: to the left of the screen.                                                                                      |
| `tile:tile.modifier->modifier.quickly`           | Turns faster. Up to three can be placed. See "Turn Speed" below.                                                                    |
| `tile:tile.modifier->modifier.slowly`            | Turns slower. Up to three can be placed. See "Turn Speed" below.                                                                    |

- At most one of toward, away from, left, right, around, north, south, east and west can be placed. With none, the actor turns clockwise, as with right.
- Quickly and slowly cannot both be placed.
- The editor reports a second direction modifier, a fourth quickly or slowly, and quickly and slowly together as a problem.

## Parameters

| Parameter                                 | Type     | Description                                                                                                                                                                                     |
| ----------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (anonymous)                               | `Actor`  | The actor, obstacle or wall to turn toward or away from, placed directly after toward or away from. Optional. Default: the rule's target, as described for `tile:tile.actuator->actuator.move`. |
| `tile:tile.parameter->parameter.priority` | `Number` | How much this turn counts when other moves and turns act on the same frame. Optional. Default: `0.5`.                                                                                           |

An actor can be placed only after toward or away from; anywhere else, the editor reports it as a problem.

## Turn Speed

Turn speeds are in degrees per second of simulation time. At a **Time Scale** of 1.0x, a second of simulation time is one second.

| Speed modifiers | Carnivore | Herbivore |
| --------------- | --------- | --------- |
| None            | 401       | 286       |
| Quickly         | 602       | 430       |
| Quickly x2      | 802       | 573       |
| Quickly x3      | 1003      | 716       |
| Slowly          | 200       | 143       |
| Slowly x2       | 134       | 95        |
| Slowly x3       | 100       | 72        |

One, two and three quickly multiply the turn speed by 1.5, 2 and 2.5; one, two and three slowly by 1/2, 1/3 and 1/4. An actor takes a moment to reach its turn speed when its turn starts to fire, and to stop turning once no turn fires.

## How It Turns

- **Left, right, and no direction modifier** turn at full turn speed on every frame the rule fires, without stopping.
- **Toward, away from, north, south, east and west** aim for a direction. They turn the shorter way round, at full turn speed while that direction is 90 degrees or more to one side, and more slowly as the actor lines up with it. When that direction is exactly behind the actor, neither way round is shorter, and they turn clockwise. Once the actor faces that way, it stops turning and keeps facing that way while the rule fires.
- Turn does not move the actor forward, and turning costs no energy.

### Turn Around

Around turns the actor half a turn and stops. On the first frame its rule fires, around takes the way opposite the one the actor faces on that frame as its aim, and keeps that aim on every following frame the rule fires, one frame after another. It turns toward that aim as north, south, east and west turn toward theirs, and once the actor faces it, keeps facing that way for as long as the rule keeps firing. On the first frame the aim is exactly behind the actor, so it turns clockwise. With no speed modifier, a carnivore comes within 2 degrees of its aim after about 0.75 seconds of simulation time, and a herbivore after about 1.2 seconds, as it slows down while it lines up.

A frame on which the rule does not fire ends the half turn. The next frame the rule fires starts a new one, from the way the actor faces on that frame. So a rule that fires on every frame turns the actor around once; a rule that fires again after a pause turns it around again. Each placed around tile keeps its own aim. To face away from a target, use away from.

## The Target

Toward and away from act on a target: the actor placed after the modifier, or, with none placed, the rule's target, the actor, obstacle or wall that `tile:tile.sensor->sensor.see`, `tile:tile.sensor->sensor.bump` or `tile:tile.sensor->sensor.hear` found on the rule's **WHEN** side or on the WHEN side of a rule above it. `tile:tile.actuator->actuator.move` describes the rule's target in full. Away from turns away from that one target, also when the sensor found several. When the target is an obstacle or a wall, turn aims by the point of its surface that is nearest to the actor's center.

In a rule with no target, turn with toward or away from has no effect.

## Behavior

- Turn acts only on frames its rule fires. With around, it also remembers its aim from one frame to the next, as "Turn Around" describes; every other turn finishes on the frame it acts.
- When a move or another turn fires on the same frame, they are combined, each counting by the square of its priority, as described for `tile:tile.parameter->parameter.priority`. A turn and a move forward at the same priority make the actor turn at half its turn speed and push forward half as hard.
- If the actor placed after the modifier is a value that is **nothing**, which means there is no value at all, such as an actor variable holding nothing or an actor that has died, turn does not act on that frame. If the priority is nothing, turn does not act either. `concept:nothing` has the details.

## Examples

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
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "When a carnivore is in sight, turns to face directly away from the nearest one."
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
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": [],
      "comment": "When a herbivore is in sight, turns to face the nearest one."
    },
    {
      "version": 1,
      "trigger": "otherwise",
      "when": [],
      "do": [
        "tile.actuator->actuator.turn",
        "tile.modifier->modifier.turn.left",
        "tile.modifier->modifier.slowly"
      ],
      "children": [],
      "comment": "On every other frame, turns counterclockwise at half its turn speed, to look around."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.actuator->actuator.move`
`tile:tile.parameter->parameter.priority`
`tile:tile.sensor->sensor.see`
`tile:tile.literal->struct:<ActorRef>->it`

```brain noframe when
{
  "tileId": "tile.modifier->modifier.barrier_kind.obstacle",
  "catalog": []
}
```

# Obstacle

Makes `see` or `bump` look for the obstacles in the world, and not for actors: the sensor returns true only when it finds an obstacle, and its target is an obstacle.

---

Place `tile:tile.modifier->modifier.barrier_kind.obstacle` after `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.bump`. No other built-in tile takes it. Only one of obstacle, `tile:tile.modifier->modifier.barrier_kind.wall`, `tile:tile.modifier->modifier.actor_kind.carnivore`, `tile:tile.modifier->modifier.actor_kind.herbivore` and `tile:tile.modifier->modifier.actor_kind.plant` can be placed after one sensor: the editor reports a second one as a problem. Without any of them, the sensor counts actors of every kind, and no obstacles or walls.

An obstacle is one of the blue-gray blocks in the world. It blocks the way and hides what is behind it. An obstacle stays where it is until you drag it with the mouse, and pulling it by a corner turns it.

## With See

`tile:tile.sensor->sensor.see` measures the distance to an obstacle from the actor's center to the nearest point of the obstacle's surface. An obstacle that is turned at an angle is measured to its own turned shape. The obstacle is seen when that point is within 600 pixels, inside the actor's cone of sight, and not hidden behind another obstacle. When several are seen, the target is the nearest one.

With `tile:tile.modifier->modifier.sight_side.front`, `tile:tile.modifier->modifier.sight_side.left` or `tile:tile.modifier->modifier.sight_side.right`, `tile:tile.sensor->sensor.see` looks for any part of the obstacle on that side, and measures to the nearest point of that part. A long obstacle can be on several sides at once. `it` and the actions still use the nearest point of the whole obstacle.

## With Bump

`tile:tile.sensor->sensor.bump` returns true on every frame on which the actor's body touches an obstacle, with no more than 1 pixel between them. When the actor touches several, the target is the nearest one.

## Using It as the Target

`tile:tile.literal->struct:<ActorRef>->it` stands for the obstacle the sensor found. It can be assigned to an actor variable, which keeps holding that same obstacle, in sight or not.

- `tile:tile.actuator->actuator.move` with toward, away from or avoid, and `tile:tile.actuator->actuator.turn` with toward or away from, steer by the point of the obstacle's surface that is nearest to the actor's center. As the actor moves along the obstacle, that point moves with it.
- `tile:tile.actuator->actuator.shoot` fires at that point. The blip disappears when it hits the obstacle.
- `tile:tile.actuator->actuator.eat` has no effect on an obstacle.
- As text, it is the word obstacle and its number, such as `obstacle 2`.

## Examples

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.barrier_kind.obstacle",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.avoid"
      ],
      "children": [],
      "comment": "When an obstacle is within 100 pixels, turns away from it, more strongly the closer it is."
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
        "tile.sensor->sensor.bump",
        "tile.modifier->modifier.barrier_kind.obstacle"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "While touching an obstacle, moves away from it."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.barrier_kind.wall`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.sight_side.front`
`tile:tile.modifier->modifier.movement.avoid`
`tile:tile.literal->struct:<ActorRef>->it`

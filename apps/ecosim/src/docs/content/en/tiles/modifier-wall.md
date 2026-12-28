```brain noframe when
{
  "tileId": "tile.modifier->modifier.barrier_kind.wall",
  "catalog": []
}
```

# Wall

Makes `see` or `bump` look for the walls of the world, and not for actors: the sensor returns true only when it finds a wall, and its target is a wall.

---

Place `tile:tile.modifier->modifier.barrier_kind.wall` after `tile:tile.sensor->sensor.see` or `tile:tile.sensor->sensor.bump`. No other built-in tile takes it. Only one of wall, `tile:tile.modifier->modifier.barrier_kind.obstacle`, `tile:tile.modifier->modifier.actor_kind.carnivore`, `tile:tile.modifier->modifier.actor_kind.herbivore` and `tile:tile.modifier->modifier.actor_kind.plant` can be placed after one sensor: the editor reports a second one as a problem. Without any of them, the sensor counts actors of every kind, and no obstacles or walls.

A wall is one of the four edges of the world. The walls keep every actor inside. As text, wall 1 is the left edge, wall 2 the right, wall 3 the top and wall 4 the bottom.

## With See

`tile:tile.sensor->sensor.see` measures the distance to a wall from the actor's center to the nearest point of the wall, which is straight across from the actor. The wall is seen when that point is within 600 pixels, inside the actor's cone of sight, and not hidden behind an obstacle. When several walls are seen, the target is the nearest one.

The world is 1024 pixels wide and 768 pixels tall, so an actor usually has a wall in sight. Place `tile:tile.modifier->modifier.distance.nearby` after wall to count only a wall within 100 pixels.

With `tile:tile.modifier->modifier.sight_side.front`, `tile:tile.modifier->modifier.sight_side.left` or `tile:tile.modifier->modifier.sight_side.right`, `tile:tile.sensor->sensor.see` looks for any part of the wall on that side, and measures to the nearest point of that part. An actor that runs at a wall at a slant sees it in front, even when the nearest point of the wall is at its side. `it` and the actions still use the nearest point of the whole wall.

## With Bump

`tile:tile.sensor->sensor.bump` returns true on every frame on which the actor's body touches a wall, with no more than 1 pixel between them. In a corner, where the actor touches two, the target is the nearest one.

## Using It as the Target

`tile:tile.literal->struct:<ActorRef>->it` stands for the wall the sensor found. It can be assigned to an actor variable, which keeps holding that same wall, in sight or not.

- `tile:tile.actuator->actuator.move` with toward, away from or avoid, and `tile:tile.actuator->actuator.turn` with toward or away from, steer by the point of the wall's surface that is nearest to the actor's center. That point is straight across from the actor.
- `tile:tile.actuator->actuator.shoot` fires at that point. The blip disappears when it hits the wall.
- `tile:tile.actuator->actuator.eat` has no effect on a wall.
- As text, it is the word wall and its number, such as `wall 2`.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.barrier_kind.wall",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.awayfrom"
      ],
      "children": [],
      "comment": "When a wall is within 100 pixels, moves away from it."
    }
  ],
  "catalog": []
}
```

## See Also

`tile:tile.modifier->modifier.barrier_kind.obstacle`
`tile:tile.sensor->sensor.see`
`tile:tile.sensor->sensor.bump`
`tile:tile.modifier->modifier.distance.nearby`
`tile:tile.modifier->modifier.sight_side.front`
`tile:tile.modifier->modifier.movement.avoid`
`tile:tile.literal->struct:<ActorRef>->it`

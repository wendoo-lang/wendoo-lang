```brain noframe when
{
  "tileId": "${tileId}",
  "catalog": []
}
```

# Teleport

Teleports the actor to a new location

---

Place `tile:${tileId}` on the **DO** side of a rule, with the place to go directly after it: a vector2, or an actor, an obstacle or a wall, such as `tile:tile.literal->struct:<ActorRef>->it` or an actor variable. With nothing placed after it, the actor goes to the rule's target, and stays where it is when the rule has no target.

- **An actor.** The actor goes to that actor's center.
- **An obstacle.** Placed after `tile:${tileId}`, it takes the actor to its center, and the actor is then pushed out at one of its sides. As the rule's target, with nothing placed after `tile:${tileId}`, it takes the actor to the point of its surface that is nearest to the actor.
- **A wall.** The actor goes to the point of the wall that is nearest to it, and is placed against the wall, inside the world.

`tile:tile.accessor->struct:<ActorRef>->position` describes what else happens to an actor that is moved to a place.

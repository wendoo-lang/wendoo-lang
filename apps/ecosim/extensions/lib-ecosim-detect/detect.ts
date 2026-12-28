import { type ActorRef, type Context, choice, modifier, optional, repeated, Sensor } from "wendoo";

const kNearbyDistanceThreshold = 100;
const kFarAwayDistanceThreshold = 300;

export default Sensor({
  name: "detect",
  id: "qqCSFiDwg0oiEVAw",
  icon: "./detect.svg",
  docs: "./detect.md",
  headOnly: true,
  args: [
    optional(
      choice(
        modifier("modifier.actor_kind.carnivore"),
        modifier("modifier.actor_kind.herbivore"),
        modifier("modifier.actor_kind.plant"),
        modifier("modifier.barrier_kind.obstacle"),
        modifier("modifier.barrier_kind.wall")
      )
    ),
    optional(
      choice(
        repeated(modifier("modifier.distance.nearby"), { max: 3 }),
        repeated(modifier("modifier.distance.faraway"), { max: 3 })
      )
    ),
    optional(
      choice(
        modifier("modifier.sight_side.front"),
        modifier("modifier.sight_side.left"),
        modifier("modifier.sight_side.right")
      )
    ),
  ],
  onExecute(ctx: Context, args): boolean {
    let candidates: ActorRef[];
    if (args.obstacle) {
      candidates = ctx.engine.getObstacles();
    } else if (args.wall) {
      candidates = ctx.engine.getWalls();
    } else if (args.carnivore) {
      candidates = ctx.engine.getActorsByArchetype("carnivore");
    } else if (args.herbivore) {
      candidates = ctx.engine.getActorsByArchetype("herbivore");
    } else if (args.plant) {
      candidates = ctx.engine.getActorsByArchetype("plant");
    } else {
      candidates = ctx.engine
        .getActorsByArchetype("carnivore")
        .concat(ctx.engine.getActorsByArchetype("herbivore"))
        .concat(ctx.engine.getActorsByArchetype("plant"));
    }

    let side: string | undefined;
    if (args.front) {
      side = "front";
    } else if (args.left) {
      side = "left";
    } else if (args.right) {
      side = "right";
    }

    let nearbyThresholdSq = kNearbyDistanceThreshold * kNearbyDistanceThreshold;
    let farAwayThresholdSq = kFarAwayDistanceThreshold * kFarAwayDistanceThreshold;
    const nearbyCount = args.nearby!;
    const farAwayCount = args.faraway!;
    if (nearbyCount > 0) {
      nearbyThresholdSq = nearbyThresholdSq / nearbyCount;
    }
    if (farAwayCount > 0) {
      farAwayThresholdSq = farAwayThresholdSq * farAwayCount;
    }

    const found: ActorRef[] = [];
    let closest: ActorRef | null = null;
    let closestDistSq = Infinity;

    for (const candidate of candidates) {
      if (candidate.id === ctx.self.id) continue;
      const point = ctx.self.nearestPointOn(candidate, side);
      if (point === null) continue;
      const dx = point.x - ctx.self.position.x;
      const dy = point.y - ctx.self.position.y;
      const distSq = dx * dx + dy * dy;

      if (nearbyCount > 0 && distSq > nearbyThresholdSq) continue;
      if (farAwayCount > 0 && distSq < farAwayThresholdSq) continue;

      found.push(candidate);
      if (distSq < closestDistSq) {
        closestDistSq = distSq;
        closest = candidate;
      }
    }

    ctx.brain.setTargetActor(closest, found);
    return closest !== null;
  },
});

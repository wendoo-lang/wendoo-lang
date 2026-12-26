import { TileIds } from "@/brain/tileids";

const modifier = (id: string): string => `tile.modifier->${id}`;
const { Modifier } = TileIds;

/** The ids of the tiles the starting brains and the expectations name. */
export const tile = {
  bump: "tile.sensor->sensor.bump",
  see: "tile.sensor->sensor.see",
  eat: "tile.actuator->actuator.eat",
  move: "tile.actuator->actuator.move",
  say: "tile.actuator->actuator.say",
  shoot: "tile.actuator->actuator.shoot",
  turn: "tile.actuator->actuator.turn",
  carnivore: modifier(Modifier.ActorKindCarnivore),
  herbivore: modifier(Modifier.ActorKindHerbivore),
  plant: modifier(Modifier.ActorKindPlant),
  toward: modifier(Modifier.MovementToward),
  awayFrom: modifier(Modifier.MovementAwayFrom),
  avoid: modifier(Modifier.MovementAvoid),
  wander: modifier(Modifier.MovementWander),
  quickly: modifier(Modifier.Quickly),
  slowly: modifier(Modifier.Slowly),
  nearby: modifier(Modifier.DistanceNearby),
  energy: "tile.accessor->struct:<ActorRef>->energy pct",
} as const;

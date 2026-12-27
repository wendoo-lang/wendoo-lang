/** The rule the home screen shows as an example: when it sees a carnivore, it moves away from it. */
export const introductionRule = {
  when: ["tile.sensor->sensor.see", "tile.modifier->modifier.actor_kind.carnivore"],
  do: ["tile.actuator->actuator.move", "tile.modifier->modifier.movement.awayfrom"],
};

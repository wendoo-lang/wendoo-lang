import type { ShippedBrainDefs } from "./content";

const MOVE = "tile.actuator->actuator.move";
const WANDER = "tile.modifier->modifier.movement.wander";
const TOWARD = "tile.modifier->modifier.movement.toward";
const QUICKLY = "tile.modifier->modifier.quickly";
const SLOWLY = "tile.modifier->modifier.slowly";
const CARNIVORE = "tile.modifier->modifier.actor_kind.carnivore";
const HERBIVORE = "tile.modifier->modifier.actor_kind.herbivore";
const PLANT = "tile.modifier->modifier.actor_kind.plant";
const SEE = "tile.sensor->sensor.see";
const BUMP = "tile.sensor->sensor.bump";
const RESTART_PAGE = ["tile.actuator->switch-page", "tile.sensor->current-page"];

/** Catalog entry and tile id of the number `value` shown in `displayFormat`. */
function number(value: number, displayFormat: string) {
  return {
    entry: {
      version: 2,
      kind: "literal",
      valueType: "number:<number>",
      value,
      valueLabel: String(value),
      displayFormat,
    },
    tileId: `tile.literal->number:<number>->${value}${displayFormat === "default" ? "" : `[${displayFormat}]`}`,
  };
}

/** Catalog entry and tile id of the text `value`. */
function text(value: string) {
  return {
    entry: {
      version: 2,
      kind: "literal",
      valueType: "string:<string>",
      value,
      valueLabel: value,
      displayFormat: "default",
    },
    tileId: `tile.literal->string:<string>->${value}`,
  };
}

const chomp = text("chomp!");
const nom = text("nom!");
const halfSecond = number(0.5, "time_seconds");
const threeQuarters = number(0.75, "percent");
const half = number(0.5, "default");

const rule = (when: readonly string[], act: readonly string[], children: readonly unknown[] = []) => ({
  version: 1,
  when,
  do: act,
  children,
});

const sayBriefly = (what: { tileId: string }) =>
  rule([], ["tile.actuator->actuator.say", what.tileId, "tile.parameter->parameter.duration", halfSecond.tileId]);

/** The persisted JSON of a brain with one page holding `rules`, which use the literals `literals`. */
function brain(name: string, literals: readonly { entry: unknown }[], rules: readonly unknown[]) {
  const pageId = `lively-${name}`;
  return {
    version: 1,
    name,
    catalog: [...literals.map(({ entry }) => entry), { version: 2, kind: "page", pageId, label: name }],
    pages: [{ version: 2, pageId, name, rules }],
  };
}

/**
 * Brains of a world where much happens at once: creatures speak from child
 * rules, a rule restarts its page, a rule reads energy against a percent
 * literal, and plants shoot.
 */
export const livelyBrains: ShippedBrainDefs = {
  carnivore: brain(
    "carnivore",
    [chomp, halfSecond],
    [
      rule([BUMP, HERBIVORE], ["tile.actuator->actuator.eat"], [sayBriefly(chomp)]),
      rule([SEE, HERBIVORE], [MOVE, TOWARD, QUICKLY], [rule([], RESTART_PAGE)]),
      rule([], [MOVE, WANDER]),
    ]
  ),
  herbivore: brain(
    "herbivore",
    [nom, halfSecond, threeQuarters],
    [
      rule([BUMP, PLANT], ["tile.actuator->actuator.eat"], [sayBriefly(nom)]),
      rule(
        [
          "tile.literal->struct:<ActorRef>->me",
          "tile.accessor->struct:<ActorRef>->energy pct",
          "tile.op->lt",
          threeQuarters.tileId,
        ],
        [],
        [rule([SEE, PLANT], [MOVE, TOWARD], [rule([], RESTART_PAGE)])]
      ),
      rule([], [MOVE, WANDER, SLOWLY]),
    ]
  ),
  plant: brain(
    "plant",
    [half],
    [rule([SEE, CARNIVORE], ["tile.actuator->actuator.shoot", "tile.parameter->parameter.rate", half.tileId])]
  ),
};

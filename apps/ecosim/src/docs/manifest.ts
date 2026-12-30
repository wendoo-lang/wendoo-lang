// ---------------------------------------------------------------------------
// App-specific documentation manifest -- metadata for sim-specific tiles
// and patterns. Content strings are loaded separately per locale via Vite
// glob imports.
//
// Each entry's `contentKey` matches the filename stem under
// content/{locale}/tiles/ or content/{locale}/patterns/.
// ---------------------------------------------------------------------------

import type { AppPatternDocMeta, AppTileDocMeta } from "@wendoo/docs";

// ---------------------------------------------------------------------------
// Tile doc metadata
// ---------------------------------------------------------------------------

export const appTileDocs: readonly AppTileDocMeta[] = [
  // -- Sensors ---------------------------------------------------------------
  {
    tileId: "tile.sensor->sensor.see",
    tags: ["vision", "sight", "target"],
    category: "Sensors",
    contentKey: "see",
  },
  {
    tileId: "tile.sensor->sensor.bump",
    tags: ["touch", "contact", "collision", "target"],
    category: "Sensors",
    contentKey: "bump",
  },
  {
    tileId: "tile.sensor->sensor.hear",
    tags: ["sound", "listen", "noise", "target"],
    category: "Sensors",
    contentKey: "hear",
  },

  // -- Actuators -------------------------------------------------------------
  {
    tileId: "tile.actuator->actuator.move",
    tags: ["movement", "speed", "steering", "wander"],
    category: "Actuators",
    contentKey: "move",
  },
  {
    tileId: "tile.actuator->actuator.eat",
    tags: ["food", "bite", "energy"],
    category: "Actuators",
    contentKey: "eat",
  },
  {
    tileId: "tile.actuator->actuator.turn",
    tags: ["rotation", "direction", "facing", "compass"],
    category: "Actuators",
    contentKey: "turn",
  },
  {
    tileId: "tile.actuator->actuator.say",
    tags: ["speech bubble", "text", "message"],
    category: "Actuators",
    contentKey: "say",
  },
  {
    tileId: "tile.actuator->actuator.shoot",
    tags: ["blip", "projectile", "energy"],
    category: "Actuators",
    contentKey: "shoot",
  },
  {
    tileId: "tile.actuator->actuator.play_sound",
    tags: ["sound", "noise", "call", "emotion"],
    category: "Actuators",
    contentKey: "play-sound",
  },

  // -- Outputs ---------------------------------------------------------------
  {
    tileId: "tile.out->boolean:<boolean>.shot fired",
    tags: ["shoot", "blip", "output"],
    category: "Actuators",
    contentKey: "output-shot-fired",
  },
  {
    tileId: "tile.out->struct:<Sound>.heard sound",
    tags: ["hear", "sound", "output"],
    category: "Sensors",
    contentKey: "output-heard-sound",
  },

  // -- Parameters & Modifiers: kind modifiers ---------------------------------
  {
    tileId: "tile.modifier->modifier.actor_kind.carnivore",
    tags: ["kind", "carnivore", "actor"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-carnivore",
  },
  {
    tileId: "tile.modifier->modifier.actor_kind.herbivore",
    tags: ["kind", "herbivore", "actor"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-herbivore",
  },
  {
    tileId: "tile.modifier->modifier.actor_kind.plant",
    tags: ["kind", "plant", "actor"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-plant",
  },
  {
    tileId: "tile.modifier->modifier.barrier_kind.obstacle",
    tags: ["kind", "obstacle", "block", "rectangle", "see", "bump"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-obstacle",
  },
  {
    tileId: "tile.modifier->modifier.barrier_kind.wall",
    tags: ["kind", "wall", "edge", "see", "bump"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-wall",
  },

  // -- Parameters & Modifiers: distance modifiers ----------------------------
  {
    tileId: "tile.modifier->modifier.distance.nearby",
    tags: ["distance", "range", "see", "hear"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-nearby",
  },
  {
    tileId: "tile.modifier->modifier.distance.faraway",
    tags: ["distance", "range", "see", "hear"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-faraway",
  },

  // -- Parameters & Modifiers: side modifiers --------------------------------
  {
    tileId: "tile.modifier->modifier.sight_side.front",
    tags: ["side", "direction", "ahead", "see"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-in-front",
  },
  {
    tileId: "tile.modifier->modifier.sight_side.left",
    tags: ["side", "direction", "left", "see"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-left",
  },
  {
    tileId: "tile.modifier->modifier.sight_side.right",
    tags: ["side", "direction", "right", "see"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-right",
  },

  // -- Parameters & Modifiers: parameters ------------------------------------
  {
    tileId: "tile.parameter->parameter.duration",
    tags: ["time", "seconds", "speech bubble"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-duration",
  },
  {
    tileId: "tile.parameter->parameter.priority",
    tags: ["priority", "steering", "weight"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-priority",
  },
  {
    tileId: "tile.parameter->parameter.rate",
    tags: ["rate", "shots per second", "shoot"],
    category: "Parameters & Modifiers",
    contentKey: "parameter-rate",
  },

  // -- Parameters & Modifiers: modifiers of actions that take time -----------
  {
    tileId: "tile.modifier->modifier.until_done",
    tags: ["wait", "finish", "sequence", "then", "sound", "play sound"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-until-done",
  },
  {
    tileId: "tile.modifier->modifier.immediately",
    tags: ["now", "interrupt", "cut off", "sound", "play sound"],
    category: "Parameters & Modifiers",
    contentKey: "modifier-immediately",
  },

  // -- Variables: app-type variable factories --------------------------------
  {
    tileId: "tile.var.factory->struct:<Vector2>",
    tags: ["variable", "vector2", "vec2", "position", "place", "x", "y"],
    category: "Variables",
    contentKey: "var-factory-vector2",
  },
  {
    tileId: "tile.var.factory->struct:<ActorRef>",
    tags: ["variable", "actor", "remember", "target"],
    category: "Variables",
    contentKey: "var-factory-actorRef",
  },
  {
    tileId: "tile.var.factory->struct:<Sound>",
    tags: ["variable", "sound", "play sound", "hear"],
    category: "Variables",
    contentKey: "var-factory-sound",
  },

  // -- Accessors: Vector2 fields ---------------------------------------------
  {
    tileId: "tile.accessor->struct:<Vector2>->x",
    tags: ["vector2", "position", "horizontal", "left", "right"],
    category: "Accessors",
    contentKey: "accessor-vector2-x",
  },
  {
    tileId: "tile.accessor->struct:<Vector2>->y",
    tags: ["vector2", "position", "vertical", "up", "down"],
    category: "Accessors",
    contentKey: "accessor-vector2-y",
  },

  // -- Accessors: ActorRef fields --------------------------------------------
  {
    tileId: "tile.accessor->struct:<ActorRef>->id",
    tags: ["actor", "number", "identity", "same actor"],
    category: "Accessors",
    contentKey: "accessor-actorRef-id",
  },
  {
    tileId: "tile.accessor->struct:<ActorRef>->position",
    tags: ["actor", "vector2", "location", "place", "move to", "teleport"],
    category: "Accessors",
    contentKey: "accessor-actorRef-position",
  },
  {
    tileId: "tile.accessor->struct:<ActorRef>->energy pct",
    tags: ["actor", "energy", "health", "hungry", "percent"],
    category: "Accessors",
    contentKey: "accessor-actorRef-energy-pct",
  },
  {
    tileId: "tile.accessor->struct:<ActorRef>->current page",
    tags: ["actor", "page", "state", "compare", "page name"],
    category: "Accessors",
    contentKey: "accessor-actorRef-current-page",
  },

  // -- Literals: actor references --------------------------------------------
  {
    tileId: "tile.literal->struct:<ActorRef>->me",
    tags: ["actor", "self", "myself"],
    category: "Literals",
    contentKey: "literal-me",
  },
  {
    tileId: "tile.literal->struct:<ActorRef>->it",
    tags: ["actor", "target", "see", "bump"],
    category: "Literals",
    contentKey: "literal-it",
  },

  // -- Literals: sounds ------------------------------------------------------
  {
    tileId: "tile.literal->struct:<Sound>->happy",
    tags: ["sound", "feeling", "joy"],
    category: "Literals",
    contentKey: "literal-sound-happy",
  },
  {
    tileId: "tile.literal->struct:<Sound>->sad",
    tags: ["sound", "feeling", "sorrow"],
    category: "Literals",
    contentKey: "literal-sound-sad",
  },
  {
    tileId: "tile.literal->struct:<Sound>->angry",
    tags: ["sound", "feeling", "anger", "threat"],
    category: "Literals",
    contentKey: "literal-sound-angry",
  },
  {
    tileId: "tile.literal->struct:<Sound>->scared",
    tags: ["sound", "feeling", "fear", "danger"],
    category: "Literals",
    contentKey: "literal-sound-scared",
  },
  {
    tileId: "tile.literal->struct:<Sound>->surprise",
    tags: ["sound", "feeling", "gasp"],
    category: "Literals",
    contentKey: "literal-sound-surprise",
  },
  {
    tileId: "tile.literal->struct:<Sound>->bored",
    tags: ["sound", "feeling", "yawn", "waiting"],
    category: "Literals",
    contentKey: "literal-sound-bored",
  },
  {
    tileId: "tile.literal->struct:<Sound>->hello",
    tags: ["sound", "talking", "greeting"],
    category: "Literals",
    contentKey: "literal-sound-hello",
  },
  {
    tileId: "tile.literal->struct:<Sound>->goodbye",
    tags: ["sound", "talking", "farewell"],
    category: "Literals",
    contentKey: "literal-sound-goodbye",
  },
  {
    tileId: "tile.literal->struct:<Sound>->laugh",
    tags: ["sound", "talking", "funny"],
    category: "Literals",
    contentKey: "literal-sound-laugh",
  },
  {
    tileId: "tile.literal->struct:<Sound>->win",
    tags: ["sound", "event", "success"],
    category: "Literals",
    contentKey: "literal-sound-win",
  },
  {
    tileId: "tile.literal->struct:<Sound>->lose",
    tags: ["sound", "event", "failure"],
    category: "Literals",
    contentKey: "literal-sound-lose",
  },
  {
    tileId: "tile.literal->struct:<Sound>->yum",
    tags: ["sound", "event", "food", "eat"],
    category: "Literals",
    contentKey: "literal-sound-yum",
  },
  {
    tileId: "tile.literal->struct:<Sound>->ouch",
    tags: ["sound", "event", "pain", "hit"],
    category: "Literals",
    contentKey: "literal-sound-ouch",
  },
  {
    tileId: "tile.literal->struct:<Sound>->zoom",
    tags: ["sound", "motion", "fast"],
    category: "Literals",
    contentKey: "literal-sound-zoom",
  },
  {
    tileId: "tile.literal->struct:<Sound>->soar",
    tags: ["sound", "motion", "fly"],
    category: "Literals",
    contentKey: "literal-sound-soar",
  },
  {
    tileId: "tile.literal->struct:<Sound>->sparkle",
    tags: ["sound", "motion", "magic"],
    category: "Literals",
    contentKey: "literal-sound-sparkle",
  },
  {
    tileId: "tile.literal->struct:<Sound>->pew",
    tags: ["sound", "shoot", "shot", "blip"],
    category: "Literals",
    contentKey: "literal-sound-pew",
  },
] as const;

// ---------------------------------------------------------------------------
// Pattern doc metadata
// ---------------------------------------------------------------------------

export const appPatternDocs: readonly AppPatternDocMeta[] = [
  {
    id: "flee-predator",
    title: "Flee from Predators",
    tags: ["herbivore", "carnivore", "run away", "priority", "survival"],
    category: "Survival",
    contentKey: "flee-predator",
  },
  {
    id: "hunt-and-eat",
    title: "Hunt and Eat",
    tags: ["carnivore", "herbivore", "chase", "eat", "food", "priority"],
    category: "Hunting",
    contentKey: "hunt-and-eat",
  },
  {
    id: "wander-default",
    title: "Default Wandering",
    tags: ["wander", "explore", "else", "priority", "idle"],
    category: "Movement",
    contentKey: "wander-default",
  },
] as const;

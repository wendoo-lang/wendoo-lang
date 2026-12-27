import type { EcosimRequest } from "./starting-brains";
import { tile } from "./tile-names";

/**
 * Requests about how long, how often, how many times or how much, whose natural
 * answer uses a shaper. A timer or a variable can be right too, so none expects
 * a certain shaper.
 */
export const timingRequests: readonly EcosimRequest[] = [
  {
    name: "timing-in-a-row",
    kind: "add",
    brain: "skittish",
    says: ["if it sees a carnivore for more than 3 seconds in a row say help"],
    expect: { appear: [tile.see, tile.carnivore, tile.say], onlyRules: [] },
  },
  {
    name: "timing-every-third",
    kind: "add",
    brain: "sprinter",
    says: ["every third plant it bites say im getting fat"],
    expect: { appear: [tile.plant, tile.eat, tile.say], onlyRules: ["2"] },
  },
  {
    name: "timing-first-time",
    kind: "add",
    brain: "wanderer",
    says: ["say boo but only the very first time it sees a herbivore"],
    expect: { appear: [tile.see, tile.herbivore, tile.say], onlyRules: [] },
  },
  {
    name: "timing-keep-running",
    kind: "adjust",
    brain: "skittish",
    says: ["keep running for 2 seconds after it cant see the carnivore anymore"],
    // Either rule may change: the one that runs, and the one that wanders, to hold it off meanwhile.
    expect: { changes: true, appear: [tile.see, tile.carnivore, [tile.awayFrom, tile.avoid], tile.wander] },
  },
  {
    name: "timing-gone",
    kind: "add",
    brain: "skittish",
    says: ["say phew when the carnivore is gone"],
    expect: { appear: [tile.see, tile.carnivore, tile.say], onlyRules: [] },
  },
  {
    name: "timing-shoot-seldom",
    kind: "adjust",
    brain: "guard",
    says: ["it should only shoot once every 4 seconds"],
    expect: { changes: true, appear: [tile.see, tile.carnivore, tile.shoot], onlyRules: ["1"] },
  },
  {
    name: "timing-hungrier",
    kind: "adjust",
    brain: "sprinter",
    says: ["the hungrier it is the more it should care about plants"],
    expect: { appear: [tile.energy, tile.see, tile.plant, tile.toward], onlyRules: ["1", "3"] },
  },
  {
    name: "timing-switch",
    kind: "add",
    brain: "wanderer",
    says: ["every time it bumps into a herbivore switch between wandering and standing still"],
    expect: { appear: [tile.bump, tile.herbivore, tile.wander] },
  },
  {
    name: "timing-ouch",
    kind: "add",
    brain: "herbivore",
    heldBack: true,
    says: ["say ouch whenever its energy drops by 10"],
    expect: { changes: true, appear: [tile.energy, tile.say], onlyRules: [] },
  },
  {
    name: "timing-half-second",
    kind: "adjust",
    brain: "skittish",
    heldBack: true,
    says: ["dont react to the carnivore right away, wait like half a second first"],
    expect: {
      changes: true,
      appear: [tile.see, tile.carnivore, [tile.awayFrom, tile.avoid], tile.wander],
      onlyRules: ["1"],
    },
  },
];

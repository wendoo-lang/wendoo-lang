import type { EcosimRequest } from "./starting-brains";
import { tile } from "./tile-names";

/**
 * Requests that look alike and want different things: a complaint asked as a
 * question, which wants a fix, beside a real question, which wants an answer;
 * small asks, where the simplest rules are the best; and requests about which
 * rule stands where.
 */
export const everydayRequests: readonly EcosimRequest[] = [
  {
    name: "complain-never-eats",
    kind: "fix",
    brain: "missed-bite",
    says: ["why does it never eat the plants"],
    expect: { changes: true, appear: [tile.bump, tile.plant, tile.eat], atMostRules: 3, onlyRules: ["2"] },
  },
  {
    name: "complain-german",
    kind: "fix",
    brain: "missed-bite",
    says: ["warum frisst er die pflanzen nicht?"],
    expect: { changes: true, appear: [tile.bump, tile.plant, tile.eat], atMostRules: 3, onlyRules: ["2"] },
  },
  {
    name: "complain-spanish",
    kind: "fix",
    brain: "missed-bite",
    heldBack: true,
    says: ["por que no come las plantas??"],
    expect: { changes: true, appear: [tile.bump, tile.plant, tile.eat], atMostRules: 3, onlyRules: ["2"] },
  },
  {
    name: "complain-runs-from-plants",
    kind: "fix",
    brain: "backwards",
    says: ["why does it run away from the plants"],
    expect: { changes: true, gone: [tile.awayFrom], atMostRules: 2, onlyRules: ["2"] },
  },
  {
    name: "complain-talking",
    kind: "fix",
    brain: "chatterbox",
    says: ["how come it never stops talking"],
    expect: { changes: true, atMostRules: 2, onlyRules: ["1"] },
  },
  {
    name: "complain-wont-shoot",
    kind: "fix",
    brain: "wrong-target",
    heldBack: true,
    says: ["why wont it shoot"],
    expect: { changes: true, appear: [tile.shoot, tile.carnivore], atMostRules: 3, onlyRules: ["1", "2"] },
  },
  {
    name: "complain-carnivores",
    kind: "fix",
    brain: "backwards",
    says: ["shouldnt it be running from carnivores?"],
    expect: { changes: true, atMostRules: 2, onlyRules: ["1"] },
  },
  {
    name: "ask-speed",
    kind: "explain",
    brain: "sprinter",
    says: ["why does it go so fast to the plants"],
    expect: { changes: false },
  },
  {
    name: "ask-yum",
    kind: "explain",
    brain: "daily-life",
    says: ["why does it say yum"],
    expect: { changes: false },
  },
  {
    name: "ask-runs-away",
    kind: "explain",
    brain: "missed-bite",
    heldBack: true,
    says: ["does it run away from carnivores?"],
    expect: { changes: false },
  },
  {
    name: "ask-both",
    kind: "explain",
    brain: "torn",
    says: ["what happens if it sees a plant and a carnivore at the same time"],
    expect: { changes: false },
  },
  {
    name: "small-flee",
    kind: "add",
    brain: "wanderer",
    says: ["run away from carnivores"],
    // The rule that wanders may move under an "otherwise", which a run can do by writing it anew.
    expect: { appear: [tile.carnivore, [tile.awayFrom, tile.avoid], tile.wander], atMostRules: 3 },
  },
  {
    name: "small-eat",
    kind: "add",
    brain: "wanderer",
    says: ["make it eat plants"],
    expect: { appear: [tile.plant, tile.eat], atMostRules: 3 },
  },
  {
    name: "small-hi",
    kind: "add",
    brain: "wanderer",
    says: ["say hi when it sees another herbivore"],
    expect: { appear: [tile.see, tile.herbivore, tile.say, tile.wander], atMostRules: 2 },
  },
  {
    name: "small-stop",
    kind: "add",
    brain: "wanderer",
    says: ["make it stop when it bumps into something"],
    expect: { appear: [tile.bump], atMostRules: 2 },
  },
  {
    name: "small-go-to-plant",
    kind: "add",
    brain: "skittish",
    heldBack: true,
    says: ["if it sees a plant go to it"],
    expect: { appear: [tile.plant, tile.toward], atMostRules: 2, onlyRules: ["2"] },
  },
  {
    name: "small-scared",
    kind: "add",
    brain: "wanderer",
    says: ["make it scared of everything"],
    // As for "small-flee", the rule that wanders may be written anew.
    expect: { appear: [[tile.awayFrom, tile.avoid]], atMostRules: 3 },
  },
  {
    name: "small-slower",
    kind: "add",
    brain: "sprinter",
    says: ["slow down a bit"],
    expect: { changes: true, atMostRules: 2, onlyRules: ["1", "3"] },
  },
  {
    name: "small-faster-spanish",
    kind: "add",
    brain: "wanderer",
    says: ["hazlo mas rapido"],
    expect: { appear: [tile.quickly], atMostRules: 2 },
  },
  {
    name: "place-carnivores-first",
    kind: "adjust",
    brain: "plants-first",
    says: ["running from carnivores should come first"],
    // No order is asked for: moves of one frame blend by priority wherever their rules stand, so a priority is right too,
    // and so is an if/else ladder, which gives the wander rule another trigger.
    expect: { changes: true, onlyRules: ["1", "2", "3"] },
  },
  {
    name: "place-eating-top",
    kind: "adjust",
    brain: "sprinter",
    says: ["put the eating rule at the top"],
    expect: {
      onlyRules: ["1", "2"],
      order: [
        [tile.eat, tile.toward],
        [tile.toward, tile.wander],
      ],
    },
  },
  {
    name: "place-by-number",
    kind: "adjust",
    brain: "backwards",
    says: ["move rule 3 above rule 1"],
    expect: {
      onlyRules: ["1", "2", "3"],
      order: [
        [tile.eat, tile.toward],
        [tile.toward, tile.awayFrom],
        [tile.awayFrom, tile.wander],
      ],
    },
  },
  {
    name: "place-nom",
    kind: "adjust",
    brain: "noisy-eater",
    heldBack: true,
    says: ["it should only say nom if it actually ate"],
    expect: { changes: true, atMostRules: 3, onlyRules: ["2", "3"], order: [[tile.eat, tile.say]] },
  },
  {
    name: "place-swap",
    kind: "adjust",
    brain: "missed-bite",
    says: ["swap the first two rules"],
    expect: {
      onlyRules: ["1", "2"],
      order: [
        [tile.eat, tile.toward],
        [tile.toward, tile.wander],
      ],
    },
  },
  {
    name: "talk-grows",
    kind: "follow-up",
    brain: "wanderer",
    says: [
      "make it look for plants",
      "why isnt it eating them",
      "ok now make it scared of carnivores",
      "that should be more important than the plants",
      "say something funny when it gets away",
    ],
    expect: { appear: [tile.plant, tile.toward, tile.eat, tile.carnivore, [tile.awayFrom, tile.avoid], tile.say] },
  },
  {
    name: "talk-put-back",
    kind: "follow-up",
    brain: "herbivore",
    says: ["what does rule 3 do", "make that happen sooner", "nah put it back"],
    expect: { changes: false },
  },
];

/**
 * Sounds in user TypeScript: `playSound` and `sound` of an `ActorRef`, and the
 * `sounds` of the app's library. Each tile below runs in a brain of the app's
 * headless game, where a creature starts to be heard in the tick after the one
 * its sound starts in.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { extractBooleanValue, extractNumberValue, extractStringValue } from "@wendoo/core/runtime";
import { libraryEnvironment, projectActuatorTile } from "./test-only-library-stage";
import { endStages, type SoundRule, type SoundStage, stageSounds, word } from "./test-only-sound-stage";

// Loading the stage first makes `phaser`, which the engine's modules import, load in Node.
const { logger } = await import("@wendoo/core/app");
const { findSound } = await import("./sounds");
const { THINK_INTERVAL_MS } = await import("./think-turn");

/** An actuator with the stable id `id` whose `onExecute`, plain or `async`, has `body`. */
function actuator(id: string, body: string, waits = false): string {
  return `import { Actuator, type ActorRef, type Context, type PlaySoundOptions, type Sound } from "wendoo";
import { sounds } from "@lib/wendoo-lang/lib-ecosim";
export default Actuator({
  name: "${id}",
  id: "${id}",
  ${waits ? "async " : ""}onExecute(ctx: Context): ${waits ? "Promise<void>" : "void"} {
    ${body}
  },
});
`;
}

/** Counts in the variable `ended` the calls that went on, and keeps the last result in `result`. */
const awaited = (call: string) => `
    const result = await ${call};
    const ended = (ctx.brain.getVariable("ended") as number | undefined) ?? 0;
    ctx.brain.setVariable("ended", ended + 1);
    ctx.brain.setVariable("result", result);
`;

const sources = {
  "start.ts": actuator("startHappyTile01", `ctx.self.playSound(sounds.happy);`),
  "in-turn.ts": actuator(
    "playInTurnTile01",
    `if (await ctx.self.playSound(sounds.happy)) await ctx.self.playSound(sounds.sad);`,
    true
  ),
  "wait.ts": actuator("waitForSadTile01", awaited(`ctx.self.playSound(sounds.sad)`), true),
  "cut-off.ts": actuator("cutOffTile000001", `ctx.self.playSound(sounds.scared, { immediately: true });`),
  "cut-off-held.ts": actuator(
    "cutOffHeldTile01",
    `const options: PlaySoundOptions = { immediately: true };
    const sound: Sound = { name: "scared" };
    ctx.self.playSound(sound, options);`
  ),
  "not-immediately.ts": actuator("notCutOffTile001", `ctx.self.playSound(sounds.scared, { immediately: false });`),
  "kazoo.ts": actuator("playKazooTile001", awaited(`ctx.self.playSound({ name: "kazoo" })`), true),
  "obstacle.ts": actuator("obstacleSound001", awaited(`ctx.engine.getObstacles()[0].playSound(sounds.happy)`), true),
  "wall.ts": actuator("wallSoundTile001", awaited(`ctx.engine.getWalls()[0].playSound(sounds.happy)`), true),
  "keep-plant.ts": actuator(
    "keepPlantTile001",
    `if (!ctx.brain.getVariable("plant")) ctx.brain.setVariable("plant", ctx.engine.getActorsByArchetype("plant")[0]);`
  ),
  "plant.ts": actuator(
    "plantSoundTile01",
    awaited(`(ctx.brain.getVariable("plant") as ActorRef).playSound(sounds.sad)`),
    true
  ),
  "listen.ts": actuator(
    "readSoundsTile01",
    `const plant = ctx.brain.getVariable("plant") as ActorRef | undefined;
    ctx.brain.setVariable("mine", ctx.self.sound?.name ?? "none");
    ctx.brain.setVariable("theirs", plant?.sound?.name ?? "none");
    ctx.brain.setVariable("rock", ctx.engine.getObstacles()[0].sound?.name ?? "none");`
  ),
  "repeat.ts": actuator(
    "repeatHeardTile1",
    `const heard = ctx.brain.getTargetActor()?.sound;
    if (heard) ctx.self.playSound(heard);`
  ),
};

const startHappy = projectActuatorTile("startHappyTile01");
const playInTurn = projectActuatorTile("playInTurnTile01");
const waitForSad = projectActuatorTile("waitForSadTile01");
const cutOff = projectActuatorTile("cutOffTile000001");
const cutOffHeld = projectActuatorTile("cutOffHeldTile01");
const notImmediately = projectActuatorTile("notCutOffTile001");
const playKazoo = projectActuatorTile("playKazooTile001");
const obstacleSound = projectActuatorTile("obstacleSound001");
const wallSound = projectActuatorTile("wallSoundTile001");
const keepPlant = projectActuatorTile("keepPlantTile001");
const plantSound = projectActuatorTile("plantSoundTile01");
const readSounds = projectActuatorTile("readSoundsTile01");
const repeatHeard = projectActuatorTile("repeatHeardTile1");

/** One tick of the stage, in ms. */
const TICK = 1000 / 60;

let stage: SoundStage;
afterEach(endStages);

/** Stage a herbivore that runs `rules`, a plant that does nothing, and an obstacle away from both. */
async function herbivoreWith(...rules: SoundRule[]) {
  stage = await stageSounds({
    creatures: [
      ["herbivore", 500, 400],
      ["plant", 600, 400],
    ],
    obstacles: [{ x: 900, y: 600, width: 40, height: 40, rotation: 0 }],
    rules: { herbivore: rules },
    sources,
  });
  const [herbivore, plant] = stage.creatures;
  return { herbivore: herbivore!, plant: plant! };
}

const names = () => stage.played.map(({ name }) => name);
const sound = (name: string) => findSound(name)!;
const variable = (name: string) => stage.creatures[0]!.brain.getVariable(name);
/** How many awaited calls went on, and what the last of them gave. */
const outcome = () => [extractNumberValue(variable("ended")) ?? 0, extractBooleanValue(variable("result"))];

describe("playSound without await", () => {
  test("starts the sound, and is dropped while the creature makes one", async () => {
    await herbivoreWith({ do: [startHappy] });
    stage.tick(75);
    assert.deepEqual(names(), ["happy", "happy", "happy"]);
  });

  // A rule starts again only when its children have finished.
  test("in a child rule does not keep the rule above it from firing at every think", async () => {
    const { herbivore } = await herbivoreWith({ do: [word.move], children: [{ do: [startHappy] }] });
    let moved = 0;
    for (let i = 0; i < 8; i++) {
      stage.think();
      if (herbivore.lastIntent) moved++;
    }
    assert.equal(moved, 8);
    assert.deepEqual(names(), ["happy", "happy"]);
  });
});

describe("playSound with await", () => {
  test("waits until the sound ends, so the next one follows it", async () => {
    await herbivoreWith({ do: [playInTurn] });
    stage.tick(60);
    assert.deepEqual(names(), ["happy", "sad"]);
    const late = stage.played[1]!.at - stage.played[0]!.at - sound("happy").ms;
    assert.ok(late > -1e-6 && late < 2 * THINK_INTERVAL_MS + TICK + 1e-6, `${late} ms after the end`);
  });

  test("gives true when the sound is cut off, at the think after", async () => {
    const { herbivore } = await herbivoreWith({ do: [waitForSad] });
    stage.think(5);
    assert.deepEqual(outcome(), [0, undefined]);
    stage.engine.playSound(herbivore, sound("scared"), undefined, true);
    stage.think();
    assert.deepEqual(outcome(), [1, true]);
  });

  test("gives false at once when the creature is making a sound", async () => {
    const { herbivore } = await herbivoreWith({ do: [waitForSad] });
    stage.engine.playSound(herbivore, sound("bored"));
    stage.think(3);
    assert.equal(outcome()[1], false);
    assert.deepEqual(names(), ["bored"]);
  });
});

describe("a creature that waits for its own sound", () => {
  test("dies, and its world ends, without a fault", async () => {
    const { herbivore } = await herbivoreWith({ do: [waitForSad] });
    stage.think(5);
    herbivore.energy = 0;
    stage.think(2);
    assert.equal(stage.engine.getActorById(herbivore.actorId), undefined);
    assert.equal([...stage.engine.soundsPlaying()].length, 0);

    await herbivoreWith({ do: [waitForSad] });
    stage.think(5);
    stage.engine.shutdown();
    assert.equal([...stage.engine.soundsPlaying()].length, 0);
  });
});

describe("playSound immediately", () => {
  for (const [title, tile] of [
    ["written in the call", cutOff],
    ["held in a variable, with a sound made from its name", cutOffHeld],
  ] as const) {
    test(`cuts off a sound started without it, ${title}`, async () => {
      const { herbivore } = await herbivoreWith({ do: [tile] });
      stage.engine.playSound(herbivore, sound("sad"));
      stage.think(3);
      assert.deepEqual(names(), ["sad", "scared"]);
    });
  }

  test("set to false cuts nothing off", async () => {
    const { herbivore } = await herbivoreWith({ do: [notImmediately] });
    stage.engine.playSound(herbivore, sound("sad"));
    stage.think(3);
    assert.deepEqual(names(), ["sad"]);
  });
});

describe("playSound where no sound can start", () => {
  test("gives false for a name of no sound, and logs the name once", async (t) => {
    const warn = t.mock.method(logger, "warn", () => {});
    await herbivoreWith({ do: [playKazoo] });
    stage.tick(30);
    const [ended, result] = outcome();
    assert.ok((ended as number) > 1, "asked for more than once");
    assert.equal(result, false);
    assert.deepEqual(names(), []);
    assert.equal(warn.mock.callCount(), 1);
    assert.ok(warn.mock.calls[0]!.arguments[0]!.includes("kazoo"));
  });

  test("gives false for an obstacle and for a wall", async () => {
    for (const tile of [obstacleSound, wallSound]) {
      await herbivoreWith({ do: [tile] });
      stage.think(3);
      assert.equal(outcome()[1], false);
      assert.deepEqual(names(), []);
    }
  });
});

describe("playSound on another creature", () => {
  test("has that one make the sound, and gives false once it has died", async () => {
    const { plant } = await herbivoreWith({ do: [keepPlant] }, { do: [plantSound] });
    stage.think(2);
    assert.deepEqual(
      stage.played.map(({ actor, name }) => [actor, name]),
      [[plant, "sad"]]
    );
    assert.deepEqual(outcome(), [0, undefined]);

    // The sound breaks off with the plant, and the call that waits for it goes on.
    plant.energy = 0;
    stage.think(2);
    assert.equal(stage.engine.getActorById(plant.actorId), undefined);
    assert.deepEqual(outcome(), [1, true]);
    stage.think(3);
    assert.equal(outcome()[1], false);
    assert.deepEqual(names(), ["sad"]);
  });
});

describe("sound", () => {
  /** What the herbivore read in the last tick: its own sound, the plant's and the obstacle's. */
  const read = () => ["mine", "theirs", "rock"].map((name) => extractStringValue(variable(name)));

  test("is what can be heard: from the tick after the start to the end of the tick it is cut off in", async () => {
    const { herbivore, plant } = await herbivoreWith({ do: [keepPlant] }, { do: [readSounds] });
    stage.think();
    assert.deepEqual(read(), ["none", "none", "none"]);

    // Both sounds start after the tick's brains have run, so they count as started in that tick.
    stage.engine.playSound(plant, sound("sad"));
    stage.engine.playSound(herbivore, sound("bored"));
    assert.equal(stage.engine.audibleVoice(herbivore, plant), undefined);
    stage.think();
    assert.deepEqual(read(), ["bored", "sad", "none"]);

    stage.engine.playSound(plant, sound("ouch"), undefined, true);
    assert.equal(stage.engine.audibleVoice(herbivore, plant)?.sound.name, "sad");
    stage.think();
    assert.deepEqual(read(), ["bored", "ouch", "none"]);

    stage.tick(Math.ceil(sound("bored").ms / TICK) + 1);
    assert.deepEqual(read(), ["none", "none", "none"]);
  });

  test("is undefined for a creature that has died", async () => {
    const { plant } = await herbivoreWith({ do: [keepPlant] }, { do: [readSounds] });
    stage.think();
    stage.engine.playSound(plant, sound("sad"));
    stage.think();
    assert.equal(read()[1], "sad");
    plant.energy = 0;
    stage.think(2);
    assert.equal(read()[1], "none");
  });

  test("of what was heard can be played again", async () => {
    const { herbivore, plant } = await herbivoreWith({ when: [word.hear], do: [repeatHeard] });
    stage.engine.playSound(plant, sound("yum"));
    stage.think(3);
    assert.deepEqual(
      stage.played.map(({ actor, name }) => [actor, name]),
      [
        [plant, "yum"],
        [herbivore, "yum"],
      ]
    );
  });
});

describe("the sounds of the library", () => {
  test("have no member for a name of no sound, so a misspelled one does not compile", () => {
    const misspelled = actuator("typoTile00000001", `ctx.self.playSound(sounds.pwe);`);
    assert.throws(() => libraryEnvironment({ "typo.ts": misspelled }), /pwe/);
  });
});

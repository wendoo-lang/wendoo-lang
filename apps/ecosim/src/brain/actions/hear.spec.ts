/**
 * `hear`: whom a creature hears, by the sound, the kind of its maker and the
 * distance, who becomes `it`, and which sound `heard sound` is. The creature that listens is a herbivore; the
 * others make a sound that lasts the whole of a case.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { StructValue } from "@wendoo/core/runtime";
import type { Actor, Archetype } from "../actor";
import { endStages, type SoundRule, type SoundStage, soundTile, stageSounds, word } from "../test-only-sound-stage";
import type { ObstaclePlacement } from "../world-definition";

// Loading the stage first makes `phaser`, which the engine's modules import, load in Node.
const { findSound } = await import("../sounds");
const { THINK_INTERVAL_MS } = await import("../think-turn");
const { extractSoundName, mkSoundValue } = await import("../type-system");

const {
  hear,
  heardSound,
  playSound,
  immediately,
  carnivore,
  plant,
  nearby,
  farAway,
  it,
  assign,
  equalTo,
  notEqualTo,
  and,
  or,
} = word;

let stage: SoundStage;
afterEach(endStages);

/** A creature that makes a sound: its kind, how far to the right of the listener it stands, and the sound. */
type Maker = readonly [archetype: Archetype, distance: number, sound: string];

/** Stage a herbivore at (200, 400) that runs `rules`, and `makers`, whose sounds have just begun. */
async function listen(rules: readonly SoundRule[], makers: readonly Maker[], obstacles?: ObstaclePlacement[]) {
  stage = await stageSounds({
    creatures: [["herbivore", 200, 400], ...makers.map(([kind, distance]) => [kind, 200 + distance, 400] as const)],
    rules: { herbivore: rules },
    obstacles,
  });
  const [self, ...others] = stage.creatures;
  others.forEach((other, index) => {
    stage.engine.playSound(other, findSound(makers[index]![2])!);
  });
  return { self: self!, others };
}

/** What `creature` has stored in its variable `name`, which holds an actor. */
const actorIn = (creature: Actor, name: string) =>
  (creature.brain.getVariable(name) as StructValue | undefined)?.native as Actor | undefined;

/** The index among `makers` of the one `WHEN hear ...filters DO $actor = it` finds; undefined when it hears none. */
async function heardBy(filters: readonly string[], makers: readonly Maker[], obstacles?: ObstaclePlacement[]) {
  const { self, others } = await listen([{ when: [hear, ...filters], do: ["$actor", assign, it] }], makers, obstacles);
  stage.think();
  const heard = actorIn(self, "actor");
  endStages();
  return heard && others.indexOf(heard);
}

describe("hear", () => {
  test("hears any sound, and only the one placed where there is one", async () => {
    const makers: Maker[] = [
      ["carnivore", 100, "sad"],
      ["plant", 200, "bored"],
    ];
    assert.equal(await heardBy([], makers), 0);
    assert.equal(await heardBy([soundTile("bored")], makers), 1);
    assert.equal(await heardBy([soundTile("happy")], makers), undefined);
  });

  test("hears one kind of creature where one is placed", async () => {
    const makers: Maker[] = [
      ["carnivore", 100, "sad"],
      ["plant", 200, "sad"],
    ];
    assert.equal(await heardBy([plant], makers), 1);
    assert.equal(await heardBy([carnivore, soundTile("sad")], makers), 0);
    assert.equal(await heardBy([word.herbivore], makers), undefined);
  });

  test("hears as far as 600 pixels, and nearby and far away by the limits of see", async () => {
    // Each filter, the farthest or nearest whole pixel that passes it, and the next one, which does not.
    const limits: readonly (readonly [filters: string[], passes: number, fails: number])[] = [
      [[], 600, 601],
      [[nearby], 100, 101],
      [[nearby, nearby], 70, 71],
      [[nearby, nearby, nearby], 57, 58],
      [[farAway], 300, 299],
      [[farAway, farAway], 425, 424],
      [[farAway, farAway, farAway], 520, 519],
    ];
    for (const [filters, passes, fails] of limits) {
      assert.equal(await heardBy(filters, [["carnivore", passes, "sad"]]), 0, `${filters.length} at ${passes}`);
      assert.equal(await heardBy(filters, [["carnivore", fails, "sad"]]), undefined, `${filters.length} at ${fails}`);
    }
  });

  test("makes the nearest maker of a sound that passes `it`, whoever began first", async () => {
    const makers: Maker[] = [
      ["plant", 300, "sad"],
      ["plant", 200, "sad"],
      ["plant", 100, "bored"],
    ];
    assert.equal(await heardBy([soundTile("sad")], makers), 1);
  });

  test("hears through an obstacle", async () => {
    const wall = { x: 300, y: 400, width: 20, height: 300, rotation: 0 };
    assert.equal(await heardBy([], [["carnivore", 200, "sad"]], [wall]), 0);
  });

  test("does not hear the creature itself", async () => {
    const { self } = await listen([{ do: [playSound] }, { when: [hear], do: ["$actor", assign, it] }], []);
    stage.tick(10);
    assert.equal(stage.played.length, 1);
    assert.equal(actorIn(self, "actor"), undefined);
  });

  test("hears nothing for a variable that holds no sound", async () => {
    const { self } = await listen([{ when: [hear, "$sound"], do: ["$actor", assign, it] }], [["plant", 100, "sad"]]);
    stage.think(2);
    assert.equal(actorIn(self, "actor"), undefined);
    self.brain.setVariable("sound", mkSoundValue("sad"));
    stage.think();
    assert.equal(actorIn(self, "actor"), stage.creatures[1]);
  });

  test("is true for as long as the sound lasts", async () => {
    const { self } = await listen([{ when: [hear], do: [] }], [["plant", 100, "ouch"]]);
    const heard: boolean[] = [];
    self.brain.events().on("rule_when_evaluated", ({ fired }) => heard.push(fired));
    stage.tick(60);
    const lasted = heard.filter((isHeard) => isHeard).length * THINK_INTERVAL_MS;
    assert.ok(Math.abs(lasted - findSound("ouch")!.ms) <= THINK_INTERVAL_MS, `${lasted} ms`);
    assert.ok(heard.lastIndexOf(true) < heard.indexOf(false), "without a gap");
  });

  // The creatures of a world think one after another, the ones spawned first ahead of the others.
  test("hears a sound from the tick after it began, whichever of the two thinks first", async () => {
    const heardAfter: number[] = [];
    for (const makerIsFirst of [true, false]) {
      stage = await stageSounds({
        creatures: [
          ["herbivore", 200, 400],
          ["herbivore", 300, 400],
        ],
        rules: {
          herbivore: [
            { when: ["$sound"], do: [playSound, "$sound"] },
            { when: [hear], do: ["$actor", assign, it] },
          ],
        },
      });
      const [first, second] = stage.creatures;
      const [maker, listener] = makerIsFirst ? [first!, second!] : [second!, first!];
      maker.brain.setVariable("sound", mkSoundValue("sad"));
      stage.think();
      assert.equal(stage.played.length, 1);
      let ticks = 0;
      for (; !actorIn(listener, "actor") && ticks < 5; ticks++) stage.think();
      heardAfter.push(ticks);
    }
    assert.deepEqual(heardAfter, [1, 1]);
  });

  // The creatures of one kind think ahead of those of another, so one maker cuts its sound off before the listener
  // thinks in that tick and the other after it.
  test("hears a sound to the end of the tick it is cut off in, and the one in its place from the next", async () => {
    for (const kind of ["carnivore", "plant"] as const) {
      stage = await stageSounds({
        creatures: [
          ["herbivore", 200, 400],
          [kind, 300, 400],
        ],
        rules: {
          herbivore: [{ when: [hear, soundTile("sad")] }, { when: [hear, soundTile("ouch")] }, { when: [hear] }],
          [kind]: [{ do: [playSound, soundTile("sad")] }, { when: ["$sound"], do: [playSound, "$sound", immediately] }],
        },
      });
      const [listener, maker] = stage.creatures;
      let fired: boolean[] = [];
      listener!.brain.events().on("rule_when_evaluated", (rule) => fired.push(rule.fired));
      /** Whether the listener hears sad, ouch and any sound in the next tick. */
      const listenOnce = () => {
        fired = [];
        stage.think();
        return fired;
      };
      stage.think();
      assert.deepEqual(listenOnce(), [true, false, true], kind);
      maker!.brain.setVariable("sound", mkSoundValue("ouch"));
      assert.deepEqual(listenOnce(), [true, false, true], kind);
      assert.equal(stage.played.length, 2);
      assert.deepEqual(listenOnce(), [false, true, true], kind);
    }
  });

  test("no longer hears a creature that has died", async () => {
    const { self, others } = await listen([{ when: [hear], do: [] }], [["plant", 100, "sad"]]);
    const fired: boolean[] = [];
    self.brain.events().on("rule_when_evaluated", (rule) => fired.push(rule.fired));
    stage.think();
    others[0]!.energy = 0;
    stage.think(2);
    assert.deepEqual(fired, [true, true, false]);
  });
});

describe("heard sound", () => {
  /** The name of the sound `creature` has stored in its variable `sound`; undefined when that holds nothing. */
  const soundIn = (creature: Actor) => extractSoundName(creature.brain.getVariable("sound"));
  /** The names of the sounds `creature` has begun, in order. */
  const playedBy = (creature: Actor) => stage.played.filter(({ actor }) => actor === creature).map(({ name }) => name);

  test("is the sound of `it`, the nearest creature that passes the filters", async () => {
    const makers: Maker[] = [
      ["plant", 400, "yum"],
      ["plant", 200, "bored"],
      ["carnivore", 90, "sad"],
    ];
    const cases: readonly (readonly [filters: string[], maker: number])[] = [
      [[], 2],
      [[nearby], 2],
      [[plant], 1],
      [[soundTile("bored")], 1],
      [[farAway], 0],
      [[plant, soundTile("yum")], 0],
    ];
    for (const [filters, maker] of cases) {
      const { self, others } = await listen(
        [
          { when: [hear, ...filters], do: ["$actor", assign, it] },
          { when: [hear, ...filters], do: ["$sound", assign, heardSound] },
        ],
        makers
      );
      stage.think();
      assert.equal(actorIn(self, "actor"), others[maker], filters.join(" "));
      assert.equal(soundIn(self), makers[maker]![2], filters.join(" "));
      endStages();
    }
  });

  test("can be played", async () => {
    const { self } = await listen([{ when: [hear], do: [playSound, heardSound] }], [["plant", 100, "sad"]]);
    stage.think();
    assert.deepEqual(playedBy(self), ["sad"]);
  });

  // `or true` has the rules fire whether or not `hear` is true.
  test("is nothing when nothing is heard any more, and then plays nothing", async () => {
    const always = [hear, or, word.true];
    const { self } = await listen(
      [
        { when: always, do: ["$sound", assign, heardSound] },
        { when: always, do: [playSound, heardSound] },
      ],
      [["plant", 100, "ouch"]]
    );
    stage.think();
    assert.equal(soundIn(self), "ouch");
    stage.tick(60);
    assert.equal(soundIn(self), undefined);
    assert.deepEqual(playedBy(self), ["ouch"]);
  });

  test("compares with a sound, after `hear` on its WHEN side and in a child rule", async () => {
    const sad = soundTile("sad");
    for (const [made, same] of [
      ["sad", true],
      ["bored", false],
    ] as const) {
      const { self } = await listen(
        [
          { when: [hear, and, heardSound, equalTo, sad] },
          { when: [hear, and, heardSound, notEqualTo, sad] },
          { when: [hear], children: [{ when: [heardSound, equalTo, sad] }, { when: [heardSound, notEqualTo, sad] }] },
        ],
        [["plant", 100, made]]
      );
      const fired: boolean[] = [];
      self.brain.events().on("rule_when_evaluated", (rule) => fired.push(rule.fired));
      stage.think();
      assert.deepEqual(fired, [same, !same, true, same, !same], made);
      endStages();
    }
  });

  test("stays in a variable after the sound has ended", async () => {
    const { self } = await listen([{ when: [hear], do: ["$sound", assign, heardSound] }], [["plant", 100, "ouch"]]);
    stage.tick(60);
    assert.equal([...stage.engine.soundsPlaying()].length, 0);
    assert.equal(soundIn(self), "ouch");
  });

  // A carnivore thinks ahead of the herbivore that listens and a plant after it, so the sound is cut off before the
  // listener thinks in that tick, and after it.
  test("is the sound that is cut off to the end of that tick, and the one in its place from the next", async () => {
    for (const kind of ["carnivore", "plant"] as const) {
      stage = await stageSounds({
        creatures: [
          ["herbivore", 200, 400],
          [kind, 300, 400],
        ],
        rules: {
          herbivore: [{ when: [hear], do: ["$sound", assign, heardSound] }],
          [kind]: [{ do: [playSound, soundTile("sad")] }, { when: ["$sound"], do: [playSound, "$sound", immediately] }],
        },
      });
      const [listener, maker] = stage.creatures;
      stage.think(2);
      maker!.brain.setVariable("sound", mkSoundValue("ouch"));
      stage.think();
      assert.equal(stage.played.length, 2);
      assert.equal(soundIn(listener!), "sad", kind);
      stage.think();
      assert.equal(soundIn(listener!), "ouch", kind);
    }
  });
});

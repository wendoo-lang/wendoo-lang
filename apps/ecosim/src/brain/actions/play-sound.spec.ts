/**
 * `play sound`: when a sound begins, when a call is dropped, what the rule that
 * plays it does meanwhile, and what `immediately` cuts off.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { RuleTriggerMode } from "@wendoo/core/brain";
import { mkNumberValue, mkStringValue } from "@wendoo/core/runtime";
import type { Actor } from "../actor";
import { endStages, type SoundRule, type SoundStage, soundTile, stageSounds, word } from "../test-only-sound-stage";

// Loading the stage first makes `phaser`, which the engine's modules import, load in Node.
const { findSound, SOUNDS } = await import("../sounds");
const { THINK_INTERVAL_MS } = await import("../think-turn");
const { mkSoundValue } = await import("../type-system");

const { playSound, untilDone, immediately, assign } = word;
const [happy, sad, scared] = [soundTile("happy"), soundTile("sad"), soundTile("scared")];
const lengthOf = (name: string) => findSound(name)!.ms;
/** One tick of the stage, in ms. */
const TICK = 1000 / 60;

let stage: SoundStage;
afterEach(endStages);

/** Stage one herbivore that runs `rules`. */
async function oneCreature(...rules: SoundRule[]) {
  stage = await stageSounds({ creatures: [["herbivore", 500, 400]], rules: { herbivore: rules } });
  return stage.creatures[0]!;
}

const names = () => stage.played.map(({ name }) => name);

/** Assert that the second sound began within `thinks` thinks of the end of the first, which is `first`. */
function assertFollows(first: string, thinks: number): void {
  const late = stage.played[1]!.at - stage.played[0]!.at - lengthOf(first);
  assert.ok(late > -1e-6 && late < thinks * THINK_INTERVAL_MS + TICK + 1e-6, `${late} ms after the end`);
}

describe("play sound", () => {
  test("plays the sound placed, over and over while its rule fires, each to its end", async () => {
    await oneCreature({ do: [playSound, happy] });
    stage.tick(75);
    assert.deepEqual(names(), ["happy", "happy", "happy"]);
    assertFollows("happy", 1);
  });

  test("plays hello when no sound is placed", async () => {
    await oneCreature({ do: [playSound] });
    stage.think();
    assert.deepEqual(names(), ["hello"]);
  });

  test("is dropped while the creature makes a sound: of two rules the upper one is heard", async () => {
    await oneCreature({ do: [playSound, sad] }, { do: [playSound, scared] });
    stage.tick(120);
    assert.deepEqual([...new Set(names())], ["sad"]);
  });

  test("plays nothing for a variable that holds none, and what it holds once it does", async () => {
    const creature = await oneCreature({ do: [playSound, "$sound"] });
    stage.think(5);
    assert.deepEqual(names(), []);
    creature.brain.setVariable("sound", mkSoundValue("yum"));
    stage.think();
    assert.deepEqual(names(), ["yum"]);
  });

  test("with a name that is of no sound plays nothing and does not hold up the rule", async () => {
    const creature = await oneCreature(
      { do: [playSound, "$sound", untilDone] },
      { trigger: RuleTriggerMode.Then, do: [playSound, happy] }
    );
    creature.brain.setVariable("sound", mkSoundValue("kazoo"));
    stage.think(3);
    assert.deepEqual(names(), ["happy"]);
  });
});

describe("a rule that plays a sound", () => {
  test("goes on at once, so a THEN rule finds the creature still sounding", async () => {
    await oneCreature({ do: [playSound, happy] }, { trigger: RuleTriggerMode.Then, do: [playSound, sad] });
    stage.tick(120);
    assert.deepEqual([...new Set(names())], ["happy"]);
  });

  test("with until done waits for the end, so a THEN rule comes after the sound", async () => {
    await oneCreature({ do: [playSound, happy, untilDone] }, { trigger: RuleTriggerMode.Then, do: [playSound, sad] });
    stage.tick(60);
    assert.deepEqual(names(), ["happy", "sad"]);
    // The first rule finishes at the think after the end, and the one below it starts at the next.
    assertFollows("happy", 2);
  });

  // A rule starts again only when its children have finished.
  test("as a child holds up its parent only with until done", async () => {
    const timesMoved = async (...sound: string[]) => {
      const creature = await oneCreature({
        do: [word.move],
        children: [{ do: [playSound, scared, ...sound] }],
      });
      let moved = 0;
      for (let i = 0; i < 5; i++) {
        stage.think();
        if (creature.lastIntent) moved++;
      }
      return moved;
    };
    assert.equal(await timesMoved(), 5);
    assert.equal(await timesMoved(untilDone), 1);
  });

  test("with until done is not held up by a call that is dropped", async () => {
    const creature = await oneCreature(
      { do: [playSound, sad, untilDone] },
      { trigger: RuleTriggerMode.Then, do: ["$text", assign, happy] }
    );
    stage.engine.playSound(creature, findSound("bored")!);
    stage.think(3);
    assert.deepEqual(creature.brain.getVariable("text"), mkStringValue("happy"));
    assert.deepEqual(names(), ["bored"]);
  });
});

describe("play sound immediately", () => {
  /** Have the creature make the sound called `name` before its rules first run, as `play sound` does without a modifier. */
  const alreadyPlaying = (creature: Actor, name: string) => stage.engine.playSound(creature, findSound(name)!);
  const sounding = () => [...stage.engine.soundsPlaying()].map(({ sound }) => sound.name);

  test("cuts off a sound that was started without it", async () => {
    const creature = await oneCreature({ do: [playSound, scared, immediately] });
    alreadyPlaying(creature, "sad");
    stage.think(2);
    assert.deepEqual(names(), ["sad", "scared"]);
    assert.deepEqual(sounding(), ["scared"]);
  });

  test("is not cut off, by a call without it or with it: of two rules that fire at every think the upper one is heard", async () => {
    await oneCreature(
      { do: [playSound, happy, immediately] },
      { do: [playSound, scared, immediately] },
      { do: [playSound, sad] }
    );
    stage.tick(75);
    assert.deepEqual(names(), ["happy", "happy", "happy"]);
    assertFollows("happy", 1);
  });

  test("lets a rule that waits for the sound it cuts off go on", async () => {
    const creature = await oneCreature(
      { do: [playSound, sad, untilDone] },
      { trigger: RuleTriggerMode.Then, do: ["$text", assign, happy] },
      { when: ["$sound"], do: [playSound, "$sound", immediately] }
    );
    stage.think(3);
    assert.deepEqual(creature.brain.getVariable("text"), mkStringValue(""));
    creature.brain.setVariable("sound", mkSoundValue("scared"));
    stage.think(3);
    assert.deepEqual(names(), ["sad", "scared"]);
    assert.deepEqual(creature.brain.getVariable("text"), mkStringValue("happy"));
  });

  test("cuts nothing off for a variable that holds none or a name that is of no sound", async () => {
    const creature = await oneCreature({ do: [playSound, "$sound", immediately] });
    alreadyPlaying(creature, "sad");
    stage.think(2);
    creature.brain.setVariable("sound", mkSoundValue("kazoo"));
    stage.think(2);
    assert.deepEqual(names(), ["sad"]);
    assert.deepEqual(sounding(), ["sad"]);
  });

  test("with until done cuts off and then waits for its own end, in either order", async () => {
    for (const modifiers of [
      [immediately, untilDone],
      [untilDone, immediately],
    ]) {
      const creature = await oneCreature(
        { do: [playSound, happy, ...modifiers] },
        // Started so itself, since the rule above fires again right after it and would cut it off.
        { trigger: RuleTriggerMode.Then, do: [playSound, scared, immediately] }
      );
      alreadyPlaying(creature, "sad");
      stage.tick(60);
      assert.deepEqual(names(), ["sad", "happy", "scared"]);
      const late = stage.played[2]!.at - stage.played[1]!.at - lengthOf("happy");
      assert.ok(late > -1e-6 && late < 2 * THINK_INTERVAL_MS + TICK + 1e-6, `${late} ms after the end`);
    }
  });
});

describe("pew", () => {
  // Pew is shorter than the wait between two shots at the highest rate, so none of them finds the last pew playing.
  test("is heard with every shot of a creature that shoots at the highest rate", async () => {
    const creature = await oneCreature({
      do: [word.shoot, word.rate, "$number"],
      children: [{ when: [word.shotFired], do: [playSound, soundTile("pew")] }],
    });
    creature.brain.setVariable("number", mkNumberValue(5));
    const shots: number[] = [];
    const spawnBlip = stage.engine.spawnBlip.bind(stage.engine);
    stage.engine.spawnBlip = (...args) => {
      const blip = spawnBlip(...args);
      if (blip) shots.push(stage.engine.tickCount);
      return blip;
    };
    const pews: number[] = [];
    for (let i = 0; i < 240; i++) {
      creature.energy = 100;
      const before = stage.played.length;
      stage.tick();
      if (stage.played.length > before) pews.push(stage.engine.tickCount);
    }
    assert.ok(shots.length >= 18, `${shots.length} shots in 4 seconds`);
    assert.deepEqual(pews, shots);
  });
});

describe("a sound", () => {
  test("is as long as its notes, whichever it is", () => {
    for (const { name, notes, ms } of SOUNDS) {
      assert.ok(ms > 0, name);
      assert.equal(
        ms,
        notes.reduce((sum, note) => sum + note.ms, 0),
        name
      );
    }
  });

  test("goes on through a new brain, and ends for a creature that is held", async () => {
    const creature = await oneCreature();
    const ended: number[] = [];
    stage.engine.playSound(creature, findSound("happy")!, () => ended.push(stage.engine.tickCount));
    stage.think();
    creature.replaceBrain();
    creature.isBeingDragged = true;
    stage.tick(5);
    assert.equal([...stage.engine.soundsPlaying()].length, 1);
    stage.tick(30);
    assert.equal([...stage.engine.soundsPlaying()].length, 0);
    assert.equal(ended.length, 1);
  });

  test("breaks off when its creature dies and when the world ends", async () => {
    const creature = await oneCreature({ do: [playSound, sad, untilDone] });
    stage.think(2);
    assert.equal([...stage.engine.soundsPlaying()].length, 1);
    creature.energy = 0;
    stage.think(2);
    assert.equal(stage.engine.getActorById(creature.actorId), undefined);
    assert.equal([...stage.engine.soundsPlaying()].length, 0);

    await oneCreature({ do: [playSound, sad, untilDone] });
    stage.think(2);
    stage.engine.shutdown();
    assert.equal([...stage.engine.soundsPlaying()].length, 0);
  });
});

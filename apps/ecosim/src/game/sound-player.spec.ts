/** What is heard follows the voices of the world, frame by frame, and never the other way round. */

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import type { Actor, Archetype } from "@/brain/actor";
import { findSound, SOUNDS } from "@/brain/sounds";
import { Voices } from "@/brain/voices";
import { WORLD_WIDTH } from "@/brain/world-definition";
import { MOST_SOUNDS, type SoundFrame, SoundPlayer, TOGETHER_MS } from "./sound-player";
import { SAMPLE_RATE } from "./sound-synthesis";
import { FakeSoundOutput } from "./test-only-sound-output";

const FRAME_MS = 16;

let output: FakeSoundOutput;
let voices: Voices;
let player: SoundPlayer;
let time: number;

beforeEach(() => {
  output = new FakeSoundOutput();
  voices = new Voices();
  player = new SoundPlayer(output);
  time = 1000;
});

/** The parts of a creature the player reads. */
const creature = (archetype: Archetype = "herbivore", x = WORLD_WIDTH / 2) =>
  ({ archetype, sprite: { x } }) as unknown as Actor;

/** Have `actor` make the sound called `name`, to `endsAt` in simulation time. */
function make(name: string, actor = creature(), { endsAt = 10_000, immediate = false } = {}): Actor {
  voices.start({ actor, sound: findSound(name)!, startTick: 0, endsAt, immediate });
  return actor;
}

/** Show the player the next frame, `ms` after the last. */
function frame({ speed = 1, isAudible = true, isMuffled = false }: Partial<SoundFrame> = {}, ms = FRAME_MS): void {
  time += ms;
  player.update({ voices: voices.playing(), time, speed, isAudible, isMuffled });
}

describe("a sound", () => {
  test("starts once and goes on until its voice ends", () => {
    make("sad", creature(), { endsAt: 100 });
    for (let i = 0; i < 5; i++) frame();
    assert.equal(output.played.length, 1);
    assert.equal(output.heard.length, 1);
    voices.endDue(100, 6);
    frame();
    assert.equal(output.heard.length, 0);
    assert.equal(output.played.length, 1);
  });

  test("makes way for the one that cuts it off, in the same frame", () => {
    const actor = make("sad");
    frame();
    make("scared", actor, { immediate: true });
    frame();
    assert.deepEqual(
      output.played.map(({ isStopped }) => isStopped),
      [true, false]
    );
  });

  test("stops with its creature", () => {
    const actor = make("sad");
    frame();
    voices.silence(actor);
    frame();
    assert.equal(output.heard.length, 0);
  });

  test("is heard from the side its creature is on, and never from one side alone", () => {
    for (const [i, x] of [0, WORLD_WIDTH / 2, WORLD_WIDTH].entries()) make(SOUNDS[i]!.name, creature("plant", x));
    frame();
    const [left, middle, right] = output.played.map(({ pan }) => pan);
    assert.ok(left! < 0 && left! > -1);
    assert.equal(middle, 0);
    assert.equal(right, -left!);
  });

  test("lasts as long as its voice between half and double speed, and not longer or shorter beyond", () => {
    const seconds = findSound("soar")!.ms / 1000;
    for (const [speed, lasts] of [
      [0.1, seconds * 2],
      [0.5, seconds * 2],
      [1, seconds],
      [2, seconds / 2],
      [4, seconds / 2],
    ] as const) {
      make("soar");
      // Far enough from the last one not to be played as one with it.
      frame({ speed }, TOGETHER_MS);
      assert.ok(
        Math.abs(output.played[output.played.length - 1]!.samples.length / SAMPLE_RATE - lasts) < 0.001,
        `at ${speed}x`
      );
    }
  });
});

describe("many sounds at once", () => {
  test("no more than the most play, and those that play go on", () => {
    for (const { name } of SOUNDS.slice(0, MOST_SOUNDS)) make(name);
    frame();
    const first = output.heard;
    assert.equal(first.length, MOST_SOUNDS);
    make(SOUNDS[MOST_SOUNDS]!.name);
    frame();
    assert.deepEqual(output.heard, first);

    // One that is over makes room for a new one, not for the one that was missed.
    first[0]!.isOver = true;
    frame();
    assert.equal(output.played.length, MOST_SOUNDS);
    make(SOUNDS[MOST_SOUNDS + 1]!.name);
    frame();
    assert.equal(output.played.length, MOST_SOUNDS + 1);
  });

  test("equal ones of one kind that start together play as one, until the last of them ends", () => {
    const [first, second] = [make("hello"), make("hello")];
    frame();
    const third = make("hello");
    frame();
    assert.equal(output.played.length, 1);
    for (const actor of [first, second]) voices.silence(actor);
    frame();
    assert.equal(output.heard.length, 1);
    voices.silence(third);
    frame();
    assert.equal(output.heard.length, 0);
  });

  test("another sound, another kind, and a later start are each heard on their own", () => {
    make("hello");
    make("sad");
    make("hello", creature("plant"));
    frame();
    assert.equal(output.heard.length, 3);
    make("hello");
    frame({}, TOGETHER_MS);
    assert.equal(output.heard.length, 4);
  });
});

describe("a world that stands still", () => {
  test("holds its sounds, which go on when it does", () => {
    make("sad");
    frame();
    frame({ speed: 0 });
    assert.equal(output.isHeld, true);
    assert.equal(output.heard.length, 1);
    frame();
    assert.equal(output.isHeld, false);
    assert.equal(output.heard.length, 1);
    assert.equal(output.played.length, 1);
  });

  test("lets a sound begun in it start when it moves on", () => {
    make("sad");
    frame({ speed: 0 });
    assert.equal(output.played.length, 0);
    frame();
    assert.equal(output.heard.length, 1);
  });
});

test("sounds are muffled without being stopped, and new ones start among them", () => {
  make("sad");
  frame();
  make("happy");
  frame({ isMuffled: true });
  assert.equal(output.isMuffled, true);
  assert.equal(output.heard.length, 2);
  frame();
  assert.equal(output.isMuffled, false);
  assert.equal(output.heard.length, 2);
});

describe("sounds that cannot be heard", () => {
  test("a silenced player stops what plays, and what is missed is not played later", () => {
    make("sad");
    frame();
    frame({ isAudible: false });
    assert.equal(output.heard.length, 0);
    make("happy");
    frame({ isAudible: false });
    frame();
    assert.equal(output.played.length, 1);
    make("angry");
    frame();
    assert.equal(output.heard.length, 1);
  });

  test("nothing is played before the output can play, nor piles up for then", () => {
    output.canPlay = false;
    for (const name of ["sad", "happy", "angry"]) {
      make(name);
      frame();
    }
    output.canPlay = true;
    frame();
    assert.equal(output.played.length, 0);
    make("win");
    frame();
    assert.equal(output.heard.length, 1);
  });

  test("the output is told of each sound missed because it cannot play, and of none that is muted", () => {
    output.canPlay = false;
    make("sad");
    frame({ isAudible: false });
    frame();
    assert.equal(output.missed, 0);
    make("happy");
    frame();
    frame();
    assert.equal(output.missed, 1);
  });
});

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Archetype } from "@/brain/actor";
import { SOUNDS, type SoundDef } from "@/brain/sounds";
import { renderSound, SAMPLE_RATE } from "./sound-synthesis";

const KINDS: readonly Archetype[] = ["carnivore", "herbivore", "plant"];

const rootMeanSquare = (samples: Float32Array) =>
  Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);

describe("the samples of a sound", () => {
  test("last as long as its notes, divided by the speed", () => {
    for (const sound of SOUNDS) {
      for (const speed of [0.5, 1, 2]) {
        const ms = (renderSound(sound, "herbivore", speed).length / SAMPLE_RATE) * 1000;
        assert.ok(Math.abs(ms - sound.ms / speed) < 0.5, `${sound.name} at ${speed}x lasts ${ms} ms`);
      }
    }
  });

  test("are within range and about equally loud, for every sound and kind", () => {
    for (const sound of SOUNDS) {
      for (const kind of KINDS) {
        const samples = renderSound(sound, kind, 1);
        const what = `${sound.name} of a ${kind}`;
        assert.ok(
          samples.every((sample) => Math.abs(sample) <= 1),
          `${what} is within range`
        );
        const loudness = rootMeanSquare(samples);
        assert.ok(loudness > 0.18 && loudness < 0.21, `${what} has a loudness of ${loudness}`);
      }
    }
  });

  test("are lower for a carnivore and higher for a plant, at every speed", () => {
    const steady: SoundDef = {
      name: "steady",
      ms: 500,
      notes: [{ wave: "sine", startHz: 440, endHz: 440, ms: 500, loudness: 1, wobbleDepth: 0, wobbleHz: 0 }],
    };
    for (const [kind, hz] of [
      ["carnivore", 440 * 0.72],
      ["herbivore", 440],
      ["plant", 440 * 1.4],
    ] as const) {
      for (const speed of [0.5, 1, 2]) {
        const samples = renderSound(steady, kind, speed);
        const cycles = samples.filter((sample, i) => i > 0 && samples[i - 1]! < 0 && sample >= 0).length;
        const heard = cycles / (samples.length / SAMPLE_RATE);
        // A count of whole cycles is off by up to one, or two swings in the half second at most.
        assert.ok(Math.abs(heard - hz) <= 5, `a ${kind} at ${speed}x is heard at ${heard} Hz`);
      }
    }
  });
});

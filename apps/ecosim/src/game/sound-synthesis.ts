import type { Archetype } from "@/brain/actor";
import type { SoundDef, SoundNote } from "@/brain/sounds";

/** Samples in a second of a rendered sound. */
export const SAMPLE_RATE = 44_100;

/** What every pitch of a sound is multiplied by, for the kind of creature that makes it. */
const KIND_PITCH: Readonly<Record<Archetype, number>> = { carnivore: 0.72, herbivore: 1, plant: 1.4 };

/** The root mean square of the samples of every sound, so that all are equally loud. */
const LOUDNESS = 0.2;

/** Longest time in seconds a note takes to swell at its start and to fade at its end. */
const NOTE_EDGE = 0.008;
/** How much quieter a note is at its end than at its start, as a part of its loudness. */
const NOTE_DECAY = 0.35;
/** How far each sample moves from the last one toward the wave, which takes the harshness off sharp waves. */
const SMOOTHING = 0.45;

/** Height of `wave` at `phase`, from 0 to 1 of its cycle. Noise is `held`, a random height for each cycle. */
function waveAt(wave: SoundNote["wave"], phase: number, held: number): number {
  switch (wave) {
    case "sine":
      return Math.sin(2 * Math.PI * phase);
    case "triangle":
      return 4 * Math.abs(phase - 0.5) - 1;
    case "square":
      return phase < 0.5 ? 0.45 : -0.45;
    case "sawtooth":
      return (2 * phase - 1) * 0.6;
    case "noise":
      return held;
    case "rest":
      return 0;
  }
}

/**
 * The samples, from -1 to 1 and {@link SAMPLE_RATE} to a second, of `sound` as
 * a creature of kind `archetype` makes it. `speed` divides its length and
 * leaves its pitch. Equal arguments give equal samples.
 */
export function renderSound(sound: SoundDef, archetype: Archetype, speed: number): Float32Array<ArrayBuffer> {
  const lengths = sound.notes.map(({ ms }) => Math.round((ms / speed / 1000) * SAMPLE_RATE));
  const samples = new Float32Array(lengths.reduce((sum, length) => sum + length, 0));
  let at = 0;
  let phase = 0;
  let seed = 1;
  let held = 0;
  let smoothed = 0;
  for (const [index, { wave, startHz, endHz, loudness, wobbleDepth, wobbleHz }] of sound.notes.entries()) {
    const length = lengths[index]!;
    if (wave === "rest") {
      at += length;
      continue;
    }
    const edge = Math.min(length / 4, SAMPLE_RATE * NOTE_EDGE);
    const glide = (endHz / startHz) ** (1 / length);
    let hz = startHz * KIND_PITCH[archetype];
    for (let i = 0; i < length; i++, at++, hz *= glide) {
      phase += (hz * (1 + wobbleDepth * Math.sin((2 * Math.PI * wobbleHz * i) / SAMPLE_RATE))) / SAMPLE_RATE;
      if (phase >= 1) {
        phase %= 1;
        seed = (seed * 16_807) % 2_147_483_647;
        held = (seed / 2_147_483_647) * 2 - 1;
      }
      smoothed += (waveAt(wave, phase, held) - smoothed) * SMOOTHING;
      const swell = Math.min(1, i / edge, (length - i) / edge);
      samples[at] = smoothed * loudness * swell * (1 - (NOTE_DECAY * i) / length);
    }
  }

  const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
  const gain = LOUDNESS / Math.sqrt(power);
  return samples.map((sample) => sample * gain);
}

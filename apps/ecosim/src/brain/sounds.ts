/** One note of a sound, or a silence between two. */
export interface SoundNote {
  /** The shape of the wave; `rest` is silence. */
  readonly wave: "sine" | "triangle" | "square" | "sawtooth" | "noise" | "rest";
  /** Pitch in hertz the note starts at and glides from. */
  readonly startHz: number;
  /** Pitch in hertz the note ends at. */
  readonly endHz: number;
  /** Length in milliseconds of simulation time. */
  readonly ms: number;
  /** From 0 to 1. */
  readonly loudness: number;
  /** How far the pitch swings to either side, as a part of the pitch. */
  readonly wobbleDepth: number;
  /** Swings of the pitch in a second. */
  readonly wobbleHz: number;
}

/** A sound a creature can make. */
export interface SoundDef {
  /** What the sound is called on its tile and in a `Sound` value. */
  readonly name: string;
  readonly notes: readonly SoundNote[];
  /** Length in milliseconds of simulation time: the sum of its notes. */
  readonly ms: number;
}

function note(
  wave: SoundNote["wave"],
  startHz: number,
  endHz: number,
  ms: number,
  loudness: number,
  wobbleDepth = 0,
  wobbleHz = 0
): SoundNote {
  return { wave, startHz, endHz, ms, loudness, wobbleDepth, wobbleHz };
}

function rest(ms: number): SoundNote {
  return note("rest", 0, 0, ms, 0);
}

function sound(name: string, ...notes: SoundNote[]): SoundDef {
  return { name, notes, ms: notes.reduce((sum, { ms }) => sum + ms, 0) };
}

/** Name of the sound `play sound` makes when no sound is placed on it. */
export const DEFAULT_SOUND_NAME = "hello";

/**
 * Every sound a creature can make, in the order the tiles are offered. Saved
 * brains name a sound by a tile id made from its name: add new ones at the end,
 * and never rename or remove one.
 */
export const SOUNDS: readonly SoundDef[] = [
  // Feelings
  sound(
    "happy",
    note("triangle", 523, 560, 110, 0.8),
    note("triangle", 659, 700, 110, 0.8),
    note("triangle", 784, 1047, 260, 0.9, 0.02, 9)
  ),
  sound("sad", note("sine", 440, 392, 330, 0.8, 0.02, 5), rest(50), note("sine", 370, 247, 620, 0.8, 0.03, 5)),
  sound(
    "angry",
    note("sawtooth", 150, 115, 230, 0.7, 0.14, 28),
    rest(50),
    note("sawtooth", 175, 90, 400, 0.8, 0.18, 31)
  ),
  sound("scared", note("triangle", 900, 1250, 120, 0.7, 0.07, 24), note("triangle", 1250, 1050, 480, 0.8, 0.09, 24)),
  sound("surprise", note("sine", 330, 360, 70, 0.6), rest(60), note("triangle", 440, 1320, 260, 0.9)),
  sound("bored", note("sine", 260, 330, 320, 0.6, 0.01, 4), note("sine", 330, 150, 780, 0.7, 0.02, 4)),
  // Talking
  sound("hello", note("triangle", 440, 470, 150, 0.8), rest(40), note("triangle", 587, 660, 250, 0.9, 0.02, 7)),
  sound("goodbye", note("triangle", 660, 587, 180, 0.8), rest(40), note("triangle", 440, 415, 360, 0.7, 0.02, 6)),
  sound(
    "laugh",
    note("triangle", 700, 620, 85, 0.8),
    rest(45),
    note("triangle", 720, 630, 85, 0.8),
    rest(45),
    note("triangle", 660, 570, 85, 0.8),
    rest(45),
    note("triangle", 610, 520, 85, 0.7),
    rest(45),
    note("triangle", 560, 440, 140, 0.6)
  ),
  // Events
  sound(
    "win",
    note("square", 523, 523, 100, 0.6),
    note("square", 659, 659, 100, 0.6),
    note("square", 784, 784, 100, 0.6),
    rest(40),
    note("square", 1047, 1047, 420, 0.7, 0.012, 7)
  ),
  sound(
    "lose",
    note("square", 392, 392, 180, 0.5),
    note("square", 349, 349, 180, 0.5),
    note("square", 311, 196, 560, 0.6, 0.03, 6)
  ),
  sound(
    "yum",
    note("noise", 900, 500, 60, 0.45),
    rest(70),
    note("noise", 900, 500, 60, 0.45),
    rest(60),
    note("sine", 294, 370, 150, 0.7),
    note("sine", 370, 277, 260, 0.7, 0.02, 6)
  ),
  sound("ouch", note("noise", 400, 150, 45, 0.7), note("triangle", 980, 420, 230, 0.9)),
  // Motion
  sound("zoom", note("sawtooth", 180, 900, 260, 0.6), note("sawtooth", 900, 120, 420, 0.5)),
  sound("soar", note("sine", 294, 880, 700, 0.7, 0.01, 5), note("sine", 880, 932, 500, 0.6, 0.02, 6)),
  sound(
    "sparkle",
    note("sine", 1568, 1568, 70, 0.6),
    note("sine", 2093, 2093, 70, 0.6),
    note("sine", 1760, 1760, 70, 0.6),
    note("sine", 2349, 2349, 70, 0.6),
    note("sine", 2093, 2093, 70, 0.6),
    note("sine", 3136, 3136, 330, 0.6, 0.004, 10)
  ),
  // Shooting
  sound("pew", note("noise", 1400, 700, 18, 0.5), note("triangle", 2100, 320, 170, 0.9)),
];

/** The sound called `name`, or undefined when there is none. */
export function findSound(name: string): SoundDef | undefined {
  return SOUNDS.find((each) => each.name === name);
}

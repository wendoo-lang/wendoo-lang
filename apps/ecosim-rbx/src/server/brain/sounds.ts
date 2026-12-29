/** A sound a creature can make. */
export interface SoundDef {
  /** What the sound is called on its tile and in a `Sound` value. */
  readonly name: string;
  /** Length in milliseconds of simulation time. */
  readonly ms: number;
}

/** Name of the sound `play sound` makes when no sound is placed on it. */
export const DEFAULT_SOUND_NAME = "hello";

/**
 * Every sound a creature can make, in the order the tiles are registered. Saved
 * brains name a sound by a tile id made from its name.
 */
export const SOUNDS: readonly SoundDef[] = [
  { name: "happy", ms: 480 },
  { name: "sad", ms: 1000 },
  { name: "angry", ms: 680 },
  { name: "scared", ms: 600 },
  { name: "surprise", ms: 390 },
  { name: "bored", ms: 1100 },
  { name: "hello", ms: 440 },
  { name: "goodbye", ms: 580 },
  { name: "laugh", ms: 660 },
  { name: "win", ms: 760 },
  { name: "lose", ms: 920 },
  { name: "yum", ms: 660 },
  { name: "ouch", ms: 275 },
  { name: "zoom", ms: 680 },
  { name: "soar", ms: 1200 },
  { name: "sparkle", ms: 680 },
  { name: "pew", ms: 188 },
];

/**
 * The sound called `name`, or undefined when there is none.
 *
 * @param name - The name to look up.
 */
export function findSound(name: string): SoundDef | undefined {
  return SOUNDS.find((each) => each.name === name);
}

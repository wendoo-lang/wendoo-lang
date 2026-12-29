import type { Actor } from "./actor";
import type { SoundDef } from "./sounds";

/** One playing of a sound by one creature. */
export interface Voice {
  readonly actor: Actor;
  readonly sound: SoundDef;
  /** The engine tick it started in. */
  readonly startTick: number;
  /** Simulation time in ms at which it ends. */
  readonly endsAt: number;
  /** Called when the sound has been played to its end. */
  readonly onEnd?: () => void;
}

/** The sounds playing in a world, at most one for each creature. */
export class Voices {
  /** In the order they started. */
  private voices: Voice[] = [];

  /** Every sound playing, in the order they started. */
  playing(): readonly Voice[] {
    return this.voices;
  }

  /**
   * Start `voice`. Returns false, and changes nothing, while its creature is
   * making a sound already.
   *
   * @param voice - The playing to start.
   */
  start(voice: Voice): boolean {
    if (this.voices.some(({ actor }) => actor === voice.actor)) return false;
    this.voices.push(voice);
    return true;
  }

  /**
   * Take out every sound that is over and return them, in the order they
   * started. The caller calls each one's {@link Voice.onEnd}.
   *
   * @param now - Simulation time in ms.
   */
  takeDue(now: number): readonly Voice[] {
    const due = this.voices.filter(({ endsAt }) => now >= endsAt);
    if (due.size() > 0) this.voices = this.voices.filter(({ endsAt }) => now < endsAt);
    return due;
  }

  /**
   * Break off the sound `actor` is making, without calling its
   * {@link Voice.onEnd}. Returns whether it was making one.
   *
   * @param actor - The creature to silence.
   */
  silence(actor: Actor): boolean {
    const index = this.voices.findIndex((voice) => voice.actor === actor);
    if (index < 0) return false;
    this.voices.remove(index);
    return true;
  }
}

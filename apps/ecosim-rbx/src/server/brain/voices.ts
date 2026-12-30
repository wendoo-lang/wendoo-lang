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
  /** Whether it cuts off a sound that is not immediate itself. An immediate one is never cut off. */
  readonly immediate: boolean;
  /** The playing it cut off, which is heard in its place in the tick it started in. Set by {@link Voices.start}. */
  readonly cutOff?: Voice;
  /** Called when the sound has been played to its end, or another has cut it off. */
  readonly onEnd?: () => void;
  /** Called when its creature dies while the sound plays. */
  readonly onBreakOff?: () => void;
}

/** The sounds playing in a world, at most one for each creature. */
export class Voices {
  /** In the order they started; one that cut another off stands in the place of that one. */
  private voices: Voice[] = [];

  /**
   * The sound `actor` is making; undefined when it is silent.
   *
   * @param actor - The creature to ask about.
   */
  of(actor: Actor): Voice | undefined {
    return this.voices.find((voice) => voice.actor === actor);
  }

  /** Every sound playing, in the order they started; one that cut another off stands in the place of that one. */
  playing(): readonly Voice[] {
    return this.voices;
  }

  /**
   * Start `voice`. When it is immediate, it cuts off a sound of its creature
   * that is not. Returns undefined, and changes nothing, while the creature is
   * making a sound that `voice` does not cut off.
   *
   * @param voice - The playing to start.
   * @returns The playing as it started. The caller calls the
   *   {@link Voice.onEnd} of its {@link Voice.cutOff}.
   */
  start(voice: Voice): Voice | undefined {
    const index = this.voices.findIndex(({ actor }) => actor === voice.actor);
    if (index < 0) {
      this.voices.push(voice);
      return voice;
    }
    const cutOff = this.voices[index];
    if (cutOff.immediate || !voice.immediate) return undefined;
    const started: Voice = { ...voice, cutOff };
    this.voices[index] = started;
    return started;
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
   * Break off the sound `actor` is making.
   *
   * @param actor - The creature to silence.
   * @returns The playing broken off, undefined when there was none. The caller
   *   calls its {@link Voice.onBreakOff}, not its {@link Voice.onEnd}.
   */
  silence(actor: Actor): Voice | undefined {
    const voice = this.of(actor);
    if (voice) this.voices = this.voices.filter((each) => each !== voice);
    return voice;
  }
}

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
  /** The playing it cut off. Set by {@link Voices.start}. */
  readonly cutOff?: Voice;
  /** Called when the sound has been played to its end, or another has cut it off. */
  readonly onEnd?: () => void;
  /** Called when its creature dies while the sound plays. */
  readonly onBreakOff?: () => void;
}

/** A playing that has ended or was cut off. */
interface PastVoice {
  readonly voice: Voice;
  /** The last engine tick it could be heard in. */
  readonly lastTick: number;
}

/** The sounds playing in a world, at most one for each creature, and those over that a creature has yet to hear. */
export class Voices {
  /** In the order they started; one that cut another off stands in the place of that one. */
  private voices: Voice[] = [];
  /** In the order they ended. */
  private past: PastVoice[] = [];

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
   * What can be heard in engine tick `tick` by a creature that last listened in
   * tick `since`. A sound can be heard from the tick after the one it started
   * in to the one it is cut off in or the last before its end. The list holds
   * those of this tick, and those over that became audible after `since`. Of
   * two sounds of one creature the earlier comes first.
   *
   * @param tick - The engine tick of the listening.
   * @param since - The engine tick the creature last listened in.
   */
  audible(tick: number, since: number): Voice[] {
    const audible: Voice[] = [];
    for (const { voice, lastTick } of this.past) {
      if (lastTick >= tick || voice.startTick >= since) audible.push(voice);
    }
    for (const voice of this.voices) {
      if (voice.startTick < tick) audible.push(voice);
    }
    return audible;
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
    this.keep(cutOff, voice.startTick);
    return started;
  }

  /**
   * Take out every sound that is over and return them, in the order they
   * started. The caller calls each one's {@link Voice.onEnd}.
   *
   * @param now - Simulation time in ms.
   * @param lastTick - The engine tick before this time.
   */
  takeDue(now: number, lastTick: number): readonly Voice[] {
    const due = this.voices.filter(({ endsAt }) => now >= endsAt);
    if (due.size() > 0) this.voices = this.voices.filter(({ endsAt }) => now < endsAt);
    for (const voice of due) this.keep(voice, lastTick);
    return due;
  }

  /**
   * Let go of the sounds over that every creature has had its chance to hear.
   *
   * @param tick - All creatures have listened in this engine tick or later.
   */
  forgetHeard(tick: number): void {
    if (this.past.size() > 0) this.past = this.past.filter(({ lastTick }) => lastTick > tick);
  }

  /**
   * Break off the sound `actor` is making. None of its sounds can be heard any
   * more.
   *
   * @param actor - The creature to silence.
   * @returns The playing broken off, undefined when there was none. The caller
   *   calls its {@link Voice.onBreakOff}, not its {@link Voice.onEnd}.
   */
  silence(actor: Actor): Voice | undefined {
    const voice = this.of(actor);
    if (voice) this.voices = this.voices.filter((each) => each !== voice);
    this.past = this.past.filter((over) => over.voice.actor !== actor);
    return voice;
  }

  /** Keep a sound that is over, unless there was no tick to hear it in. */
  private keep(voice: Voice, lastTick: number): void {
    if (lastTick > voice.startTick) this.past.push({ voice, lastTick });
  }
}

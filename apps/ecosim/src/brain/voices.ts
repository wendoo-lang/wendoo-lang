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
  private readonly byActor = new Map<Actor, Voice>();

  /** The sound `actor` is making; undefined when it is silent. */
  of(actor: Actor): Voice | undefined {
    return this.byActor.get(actor);
  }

  /** Every sound playing, in the order they started. */
  playing(): Iterable<Voice> {
    return this.byActor.values();
  }

  /** Start `voice`. Returns false, and changes nothing, while its creature is making a sound already. */
  start(voice: Voice): boolean {
    if (this.byActor.has(voice.actor)) return false;
    this.byActor.set(voice.actor, voice);
    return true;
  }

  /** End every sound that is over at simulation time `now`, in ms, and call its {@link Voice.onEnd}. */
  endDue(now: number): void {
    for (const voice of this.byActor.values()) {
      if (now < voice.endsAt) continue;
      this.byActor.delete(voice.actor);
      voice.onEnd?.();
    }
  }

  /** Break off the sound `actor` is making, if any, without calling its {@link Voice.onEnd}. */
  silence(actor: Actor): void {
    this.byActor.delete(actor);
  }

  /** Break off every sound, without calling any {@link Voice.onEnd}. */
  silenceAll(): void {
    this.byActor.clear();
  }
}

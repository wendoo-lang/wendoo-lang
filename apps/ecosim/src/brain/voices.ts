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
  private readonly byActor = new Map<Actor, Voice>();

  /** The sound `actor` is making; undefined when it is silent. */
  of(actor: Actor): Voice | undefined {
    return this.byActor.get(actor);
  }

  /** Every sound playing, in the order they started; one that cut another off stands in the place of that one. */
  playing(): Iterable<Voice> {
    return this.byActor.values();
  }

  /**
   * Start `voice`. When it is immediate, it cuts off a sound of its creature
   * that is not, whose {@link Voice.onEnd} is called. Returns false, and changes
   * nothing, while the creature is making a sound that `voice` does not cut off.
   */
  start(voice: Voice): boolean {
    const playing = this.byActor.get(voice.actor);
    if (playing && (playing.immediate || !voice.immediate)) return false;
    this.byActor.set(voice.actor, { ...voice, cutOff: playing });
    playing?.onEnd?.();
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

  /** Break off the sound `actor` is making, if any, and call its {@link Voice.onBreakOff}, not its {@link Voice.onEnd}. */
  silence(actor: Actor): void {
    const voice = this.byActor.get(actor);
    this.byActor.delete(actor);
    voice?.onBreakOff?.();
  }

  /** Break off every sound, without calling any {@link Voice.onEnd} or {@link Voice.onBreakOff}. */
  silenceAll(): void {
    this.byActor.clear();
  }
}

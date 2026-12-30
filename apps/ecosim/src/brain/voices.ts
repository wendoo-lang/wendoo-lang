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
  private readonly byActor = new Map<Actor, Voice>();
  /** In the order they ended. */
  private past: PastVoice[] = [];

  /** The sound `actor` is making; undefined when it is silent. */
  of(actor: Actor): Voice | undefined {
    return this.byActor.get(actor);
  }

  /** Every sound playing, in the order they started; one that cut another off stands in the place of that one. */
  playing(): Iterable<Voice> {
    return this.byActor.values();
  }

  /**
   * What can be heard in engine tick `tick` by a creature that last listened in
   * tick `since`. A sound can be heard from the tick after the one it started
   * in to the one it is cut off in or the last before its end. The list holds
   * those of this tick, and those over that became audible after `since`. Of
   * two sounds of one creature the earlier comes first.
   */
  audible(tick: number, since: number): Voice[] {
    const audible: Voice[] = [];
    for (const { voice, lastTick } of this.past) {
      if (lastTick >= tick || voice.startTick >= since) audible.push(voice);
    }
    for (const voice of this.byActor.values()) {
      if (voice.startTick < tick) audible.push(voice);
    }
    return audible;
  }

  /**
   * Start `voice`. When it is immediate, it cuts off a sound of its creature
   * that is not, whose {@link Voice.onEnd} is called. Returns false, and changes
   * nothing, while the creature is making a sound that `voice` does not cut off.
   */
  start(voice: Voice): boolean {
    const playing = this.byActor.get(voice.actor);
    if (playing && (playing.immediate || !voice.immediate)) return false;
    if (playing) this.keep(playing, voice.startTick);
    this.byActor.set(voice.actor, voice);
    playing?.onEnd?.();
    return true;
  }

  /**
   * End every sound that is over at simulation time `now`, in ms, and call its
   * {@link Voice.onEnd}. `lastTick` is the engine tick before this time.
   */
  endDue(now: number, lastTick: number): void {
    for (const voice of this.byActor.values()) {
      if (now < voice.endsAt) continue;
      this.byActor.delete(voice.actor);
      this.keep(voice, lastTick);
      voice.onEnd?.();
    }
  }

  /** Let go of the sounds over that every creature has had its chance to hear, all having listened in tick `tick` or later. */
  forgetHeard(tick: number): void {
    if (this.past.length > 0) this.past = this.past.filter(({ lastTick }) => lastTick > tick);
  }

  /**
   * Break off the sound `actor` is making, if any, and call its
   * {@link Voice.onBreakOff}, not its {@link Voice.onEnd}. None of its sounds
   * can be heard any more.
   */
  silence(actor: Actor): void {
    const voice = this.byActor.get(actor);
    this.byActor.delete(actor);
    this.past = this.past.filter((over) => over.voice.actor !== actor);
    voice?.onBreakOff?.();
  }

  /** Break off every sound, without calling any {@link Voice.onEnd} or {@link Voice.onBreakOff}. */
  silenceAll(): void {
    this.byActor.clear();
    this.past = [];
  }

  /** Keep a sound that is over, unless there was no tick to hear it in. */
  private keep(voice: Voice, lastTick: number): void {
    if (lastTick > voice.startTick) this.past.push({ voice, lastTick });
  }
}

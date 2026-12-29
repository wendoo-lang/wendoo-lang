import type { Archetype } from "@/brain/actor";
import type { SoundDef } from "@/brain/sounds";
import type { Voice } from "@/brain/voices";
import { WORLD_WIDTH } from "@/brain/world-definition";
import type { PlayingSound, SoundOutput } from "./sound-output";
import { renderSound } from "./sound-synthesis";

/** Most sounds played at once. One that would be more is not heard. */
export const MOST_SOUNDS = 8;

/** Milliseconds within which equal sounds of one kind of creature are played as one. */
export const TOGETHER_MS = 50;

/** The time scales between which a sound is made longer or shorter. */
const SLOWEST = 0.5;
const FASTEST = 2;

/** How far to the side a sound at the edge of the world is heard, where 1 is one speaker alone. */
const WIDEST_PAN = 0.4;

/** Milliseconds a sound fades in when its creature ends it, and when all sounds are silenced. */
const END_FADE = 8;
const SILENCE_FADE = 80;

/** What a {@link SoundPlayer} is told on each frame. */
export interface SoundFrame {
  /** The sounds the creatures are making. */
  readonly voices: Iterable<Voice>;
  /** Clock time of the frame in ms. */
  readonly time: number;
  /** Simulation time to clock time. At 0 the world stands still, and its sounds are held. */
  readonly speed: number;
  /** Whether the sounds are to be heard. */
  readonly isAudible: boolean;
  /** Whether they are heard as if from behind a wall. */
  readonly isMuffled: boolean;
}

/** A sound in the output, played for one or more voices. */
interface Playback {
  readonly sound: SoundDef;
  readonly archetype: Archetype;
  readonly startedAt: number;
  /** The voices it is heard for, and which still go on. */
  readonly voices: Set<Voice>;
  readonly playing: PlayingSound;
}

/**
 * Plays the sounds the creatures of a world make to the person. It follows the
 * voices it is shown and changes nothing in the world. A sound is heard from
 * its start or not at all: one that starts while it cannot be heard is missed.
 * Call {@link update} once for each frame.
 */
export class SoundPlayer {
  private playbacks: Playback[] = [];
  /** The voices of the last frame, each of which was played or missed. */
  private handled: ReadonlySet<Voice> = new Set();
  /** The samples of each sound made so far, at {@link renderedSpeed}. */
  private readonly rendered = new Map<string, Float32Array<ArrayBuffer>>();
  private renderedSpeed = 1;

  constructor(private readonly output: SoundOutput) {}

  /** Start, stop, hold, release and muffle sounds, so that what is heard fits `frame`. */
  update({ voices, time, speed, isAudible, isMuffled }: SoundFrame): void {
    const isHeld = speed === 0;
    this.output.setHeld(isHeld);
    this.output.setMuffled(isMuffled);
    const going = new Set(voices);
    this.stopEnded(going);
    if (!isAudible) this.silence();
    for (const voice of going) {
      if (this.handled.has(voice)) continue;
      // It starts, at the speed of that time, when the world moves on.
      if (isHeld) going.delete(voice);
      else if (!isAudible) continue;
      else if (this.output.canPlay) this.start(voice, time, speed);
      else this.output.noteMissed();
    }
    this.handled = going;
  }

  /** Fade out everything that is heard. */
  silence(): void {
    for (const { playing } of this.playbacks) playing.stop(SILENCE_FADE);
    this.playbacks = [];
  }

  /** Stop each sound none of whose voices is in `going`. */
  private stopEnded(going: ReadonlySet<Voice>): void {
    this.playbacks = this.playbacks.filter(({ voices, playing }) => {
      for (const voice of voices) if (!going.has(voice)) voices.delete(voice);
      if (voices.size > 0) return true;
      playing.stop(END_FADE);
      return false;
    });
  }

  private start(voice: Voice, time: number, speed: number): void {
    const { sound, actor } = voice;
    const { archetype } = actor;
    const together = this.playbacks.find(
      (each) => each.sound === sound && each.archetype === archetype && time - each.startedAt < TOGETHER_MS
    );
    if (together) {
      together.voices.add(voice);
      return;
    }
    if (this.playbacks.filter(({ playing }) => !playing.isOver).length >= MOST_SOUNDS) return;
    const pan = WIDEST_PAN * Math.max(-1, Math.min(1, (2 * actor.sprite.x) / WORLD_WIDTH - 1));
    const playing = this.output.play(this.samplesOf(sound, archetype, speed), pan);
    this.playbacks.push({ sound, archetype, startedAt: time, voices: new Set([voice]), playing });
  }

  private samplesOf(sound: SoundDef, archetype: Archetype, speed: number): Float32Array<ArrayBuffer> {
    const renderedSpeed = Math.max(SLOWEST, Math.min(speed, FASTEST));
    if (renderedSpeed !== this.renderedSpeed) {
      this.rendered.clear();
      this.renderedSpeed = renderedSpeed;
    }
    const key = `${archetype} ${sound.name}`;
    const kept = this.rendered.get(key);
    if (kept) return kept;
    const samples = renderSound(sound, archetype, renderedSpeed);
    this.rendered.set(key, samples);
    return samples;
  }
}

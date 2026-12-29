import { SAMPLE_RATE } from "./sound-synthesis";

/** A sound handed to a {@link SoundOutput}. */
export interface PlayingSound {
  /** Whether it has been played to its end. */
  readonly isOver: boolean;
  /** Fade it out within `fadeMs` and end it; at once while the output is held. */
  stop(fadeMs: number): void;
}

/** Where the sounds of a game are heard. */
export interface SoundOutput {
  /** Whether a sound played now is heard, or is heard once the output is no longer held. */
  readonly canPlay: boolean;
  /** Play `samples`, {@link SAMPLE_RATE} to a second, from `pan`: -1 is left, 0 the middle, 1 right. Call only while {@link canPlay}. */
  play(samples: Float32Array<ArrayBuffer>, pan: number): PlayingSound;
  /** Hold every sound where it is, or let all go on from there. */
  setHeld(isHeld: boolean): void;
  /** Have every sound, those under way too, heard as if from behind a wall, or plainly again. */
  setMuffled(isMuffled: boolean): void;
  /** Go silent and let go of the audio device. */
  close(): void;
}

/** Loudness of every sound, as a part of its samples. */
const LEVEL = 0.5;

/** Level in decibels that the limiter begins to hold the sum of all sounds down at. */
const LIMIT_DB = -9;
const LIMIT_RATIO = 20;
/**
 * Undoes the gain a `DynamicsCompressorNode` adds of its own accord, which the
 * Web Audio specification sets at 0.6 of what it takes off a full signal, in decibels.
 */
const MAKEUP_UNDONE = 10 ** ((LIMIT_DB * (1 - 1 / LIMIT_RATIO) * 0.6) / 20);

/** Seconds in which all sounds fade before they are held, and swell when they go on. */
const HOLD_FADE = 0.01;

/**
 * What a wall does to a sound: how much it takes off the high tones, in
 * decibels, how high in hertz those begin, and the part of the level it leaves
 * to all. A shelf takes no more than its amount off the highest sound, so all
 * stay audible.
 */
const WALL_DB = -14;
const WALL_HZ = 500;
const WALL_LEVEL = 0.4;
/** Seconds the wall takes to come and to go. */
const WALL_FADE = 0.2;

/** Events a browser takes for the person's leave to play audio. */
const GESTURES = ["pointerdown", "pointerup", "keydown", "click"] as const;

/**
 * The computer's speakers, through Web Audio. Browsers play nothing before the
 * person has clicked or pressed a key on the page, so {@link SoundOutput.canPlay}
 * is false until then, and for good where there is no audio. It is held while
 * the page is hidden too. Call {@link SoundOutput.close} when its game goes.
 */
export function openSpeakers(): SoundOutput {
  let context: AudioContext | undefined;
  /** What every sound goes into. */
  let mixer: GainNode | undefined;
  /** Take the high tones off the mix and turn it down, while it is muffled. */
  let wall: { readonly shelf: BiquadFilterNode; readonly level: GainNode } | undefined;
  let hasLeave = false;
  let isHeldByGame = false;
  let isHeld = document.hidden;
  let isMuffled = false;
  let suspension: ReturnType<typeof setTimeout> | undefined;

  /** Move `param` evenly from where it is to `value`. */
  const glide = (param: AudioParam, value: number, seconds: number) => {
    const now = context?.currentTime ?? 0;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + seconds);
  };

  const fadeAllTo = (level: number) => {
    if (mixer) glide(mixer.gain, level, HOLD_FADE);
  };

  const wallDb = () => (isMuffled ? WALL_DB : 0);
  const wallLevel = () => (isMuffled ? WALL_LEVEL : 1);
  const setMuffled = (muffled: boolean) => {
    if (muffled === isMuffled) return;
    isMuffled = muffled;
    if (!wall) return;
    // The clock of a held context stands, so a glide would be heard once it goes on.
    const seconds = isHeld ? 0 : WALL_FADE;
    glide(wall.shelf.gain, wallDb(), seconds);
    glide(wall.level.gain, wallLevel(), seconds);
  };

  /** Fade out, and call `then` when that is done. */
  const fadeOutAll = (then: () => void) => {
    clearTimeout(suspension);
    fadeAllTo(0);
    suspension = setTimeout(then, 2 * HOLD_FADE * 1000);
  };

  const resume = () => {
    // Refused without the person's leave; the next gesture asks again.
    context?.resume().catch(() => {});
  };

  const suspend = () => {
    context?.suspend().catch(() => {});
  };

  const followHold = () => {
    const shouldHold = isHeldByGame || document.hidden;
    if (shouldHold === isHeld) return;
    isHeld = shouldHold;
    if (isHeld) {
      fadeOutAll(suspend);
    } else {
      clearTimeout(suspension);
      resume();
      fadeAllTo(LEVEL);
    }
  };

  const followState = () => {
    if (context?.state === "running") {
      hasLeave = true;
      // It can begin to run while the output is held.
      if (isHeld) suspend();
    } else if (!isHeld) {
      // It stopped though nobody holds it, as for a phone call, and needs leave again.
      hasLeave = false;
    }
  };

  const open = () => {
    if (context) return;
    try {
      context = new AudioContext();
    } catch {
      stopAsking();
      return;
    }
    mixer = new GainNode(context, { gain: isHeld ? 0 : LEVEL });
    wall = {
      shelf: new BiquadFilterNode(context, { type: "highshelf", frequency: WALL_HZ, gain: wallDb() }),
      level: new GainNode(context, { gain: wallLevel() }),
    };
    const limiter = new DynamicsCompressorNode(context, {
      threshold: LIMIT_DB,
      ratio: LIMIT_RATIO,
      knee: 0,
      attack: 0.002,
      release: 0.1,
    });
    mixer
      .connect(wall.shelf)
      .connect(wall.level)
      .connect(limiter)
      .connect(new GainNode(context, { gain: MAKEUP_UNDONE }))
      .connect(context.destination);
    context.addEventListener("statechange", followState);
    followState();
  };

  const askForLeave = () => {
    // Some presses, such as Escape, are no leave.
    if (hasLeave || navigator.userActivation?.hasBeenActive === false) return;
    open();
    resume();
  };
  const stopAsking = () => {
    for (const gesture of GESTURES) window.removeEventListener(gesture, askForLeave, { capture: true });
  };

  document.addEventListener("visibilitychange", followHold);
  if (typeof AudioContext !== "undefined") {
    for (const gesture of GESTURES) window.addEventListener(gesture, askForLeave, { capture: true, passive: true });
    if (navigator.userActivation?.hasBeenActive) askForLeave();
  }

  return {
    get canPlay() {
      return hasLeave;
    },
    play: (samples, pan) => {
      if (!context || !mixer) throw new Error("The speakers cannot play yet.");
      const buffer = new AudioBuffer({ length: samples.length, sampleRate: SAMPLE_RATE });
      buffer.copyToChannel(samples, 0);
      const source = new AudioBufferSourceNode(context, { buffer });
      const fader = new GainNode(context);
      source.connect(fader).connect(new StereoPannerNode(context, { pan })).connect(mixer);
      let isOver = false;
      source.addEventListener("ended", () => {
        isOver = true;
      });
      source.start();
      return {
        get isOver() {
          return isOver;
        },
        stop: (fadeMs) => {
          if (isOver || !context) return;
          if (isHeld) {
            source.disconnect();
            source.stop();
            return;
          }
          const now = context.currentTime;
          const end = now + fadeMs / 1000;
          fader.gain.setValueAtTime(1, now);
          fader.gain.linearRampToValueAtTime(0, end);
          source.stop(end);
        },
      };
    },
    setHeld: (held) => {
      isHeldByGame = held;
      followHold();
    },
    setMuffled,
    close: () => {
      stopAsking();
      document.removeEventListener("visibilitychange", followHold);
      fadeOutAll(() => {
        context?.close().catch(() => {});
      });
    },
  };
}

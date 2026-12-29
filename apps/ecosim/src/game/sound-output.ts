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
  /** Tell the output of a sound the person was to hear and did not, since it cannot play. */
  noteMissed(): void;
  /** Hold every sound where it is, or let all go on from there. */
  setHeld(isHeld: boolean): void;
  /** Have every sound, those under way too, heard as if from behind a wall, or plainly again. */
  setMuffled(isMuffled: boolean): void;
  /** Go silent and let go of the audio device. */
  close(): void;
}

/**
 * Whether the browser keeps the speakers silent until the person clicks or
 * presses a key: `none` while it does not, while that is not known yet and where
 * there is no audio; `missed` once a sound went unheard because of it.
 */
export type SoundBlock = "none" | "blocked" | "missed";

/** The computer's speakers, which the browser may block. */
export interface Speakers extends SoundOutput {
  readonly block: SoundBlock;
  /** Call `listener` after {@link block} changed. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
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

/** Milliseconds audio is given to start in. A browser does not say that it blocks it. */
export const START_PATIENCE_MS = 1000;

/**
 * The computer's speakers, through Web Audio. They try to start at once, and
 * where the browser refuses, again at each click and key press on the page.
 * {@link SoundOutput.canPlay} is false until they have started, and for good
 * where there is no audio. They are held while the page is hidden too. Call
 * {@link SoundOutput.close} when their game goes.
 */
export function openSpeakers(): Speakers {
  let context: AudioContext | undefined;
  /** What every sound goes into. */
  let mixer: GainNode | undefined;
  /** Take the high tones off the mix and turn it down, while it is muffled. */
  let wall: { readonly shelf: BiquadFilterNode; readonly level: GainNode } | undefined;
  /** The browser's leave to play. It stays `asked` until audio starts or {@link START_PATIENCE_MS} have passed. */
  let leave: "asked" | "given" | "refused" = "asked";
  /** Whether a sound went unheard since there last was leave. */
  let hasMissed = false;
  let patience: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  let isHeldByGame = false;
  let isHeld = document.hidden;
  let isMuffled = false;
  let suspension: ReturnType<typeof setTimeout> | undefined;

  const blockNow = (): SoundBlock => {
    if (leave !== "refused") return "none";
    return hasMissed ? "missed" : "blocked";
  };

  /** Make a change to what {@link blockNow} is read from, and tell the listeners if it gives another answer. */
  const change = (make: () => void) => {
    const before = blockNow();
    make();
    if (blockNow() !== before) for (const listener of [...listeners]) listener();
  };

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
    // Without leave it is refused or stays pending; the next gesture asks again.
    context?.resume().catch(() => {});
  };

  const suspend = () => {
    context?.suspend().catch(() => {});
  };

  /** Take leave for refused unless audio runs in time. That cannot be told of a suspended context, or on a hidden page. */
  const awaitStart = () => {
    clearTimeout(patience);
    patience = setTimeout(() => {
      const isSuspended = isHeld && leave === "given";
      if (isSuspended || document.hidden || context?.state === "running") return;
      change(() => {
        leave = "refused";
      });
    }, START_PATIENCE_MS);
  };

  const followHold = () => {
    const shouldHold = isHeldByGame || document.hidden;
    if (shouldHold === isHeld) return;
    isHeld = shouldHold;
    if (isHeld) {
      fadeOutAll(() => {
        // One that is still to start is suspended once it has, which tells whether there is leave.
        if (leave !== "asked") suspend();
      });
    } else {
      clearTimeout(suspension);
      fadeAllTo(LEVEL);
      if (context) {
        resume();
        awaitStart();
      }
    }
  };

  const followState = () => {
    if (context?.state === "running") {
      change(() => {
        leave = "given";
        hasMissed = false;
      });
      // It can begin to run while the output is held.
      if (isHeld) suspend();
    } else if (!isHeld) {
      // It stopped though nobody holds it, as for a phone call, and may need leave again.
      if (leave === "given") leave = "asked";
      awaitStart();
    }
  };

  const open = () => {
    try {
      context = new AudioContext();
    } catch {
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
    for (const gesture of GESTURES) window.addEventListener(gesture, askForLeave, { capture: true, passive: true });
    if (!isHeld) resume();
    followState();
  };

  const askForLeave = () => {
    if (leave !== "given") resume();
  };

  document.addEventListener("visibilitychange", followHold);
  if (typeof AudioContext !== "undefined") open();

  return {
    get canPlay() {
      return leave === "given";
    },
    get block() {
      return blockNow();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    noteMissed: () => {
      change(() => {
        hasMissed = true;
      });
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
      clearTimeout(patience);
      listeners.clear();
      context?.removeEventListener("statechange", followState);
      for (const gesture of GESTURES) window.removeEventListener(gesture, askForLeave, { capture: true });
      document.removeEventListener("visibilitychange", followHold);
      fadeOutAll(() => {
        context?.close().catch(() => {});
      });
    },
  };
}

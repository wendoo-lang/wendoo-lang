import type { PlayingSound, SoundOutput } from "./sound-output";

/** A sound handed to a {@link FakeSoundOutput}. A case may set `isOver`, as an output does at its end. */
export interface FakePlaying extends PlayingSound {
  readonly samples: Float32Array;
  readonly pan: number;
  isOver: boolean;
  isStopped: boolean;
}

/** A sound output that plays nothing and records what it is asked for. It may play from the start. */
export class FakeSoundOutput implements SoundOutput {
  canPlay = true;
  isHeld = false;
  isMuffled = false;
  /** How many sounds it was told the person missed. */
  missed = 0;
  /** Every sound handed over, in order. */
  readonly played: FakePlaying[] = [];

  /** The sounds that were neither stopped nor are over. */
  get heard(): FakePlaying[] {
    return this.played.filter(({ isStopped, isOver }) => !isStopped && !isOver);
  }

  play(samples: Float32Array, pan: number): PlayingSound {
    const playing: FakePlaying = {
      samples,
      pan,
      isOver: false,
      isStopped: false,
      stop: () => {
        playing.isStopped = true;
      },
    };
    this.played.push(playing);
    return playing;
  }

  noteMissed(): void {
    this.missed++;
  }

  setHeld(isHeld: boolean): void {
    this.isHeld = isHeld;
  }

  setMuffled(isMuffled: boolean): void {
    this.isMuffled = isMuffled;
  }

  close(): void {}
}

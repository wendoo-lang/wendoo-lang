import { logger } from "@wendoo/core/app";

/** How the world is drawn at present. */
export interface DrawingEffort {
  /** Most canvas pixels to a world pixel. */
  readonly mostDensity: number;
  /** Whether the world is drawn 30 times a second or a little more, instead of on every refresh of the screen. */
  readonly isHalfRate: boolean;
}

/** What the frame rate depends on beside the {@link DrawingEffort}. */
export interface DrawingConditions {
  /** Canvas pixels to a world pixel where no step holds them down. */
  readonly density: number;
  /** Names all else that changes how much there is to draw and to work out: the project, the editor, the population. */
  readonly load: string;
}

/** The steps down, in the order they are taken. */
const STEPS = ["density 1.5", "density 1", "half rate"] as const;
type Step = (typeof STEPS)[number];

const STEP_DENSITY: Partial<Record<Step, number>> = { "density 1.5": 1.5, "density 1": 1 };
/** A canvas with less than this many times the pixels of a step across is not worth the step. */
const LEAST_REDUCTION = 1.15;

/** Drawings a second under which frames come late. A screen of 50 Hz is over it. */
const LATE_RATE = 47;
/** Drawings a second over which half the rate is a step down at all. */
const HALF_RATE_WORTH = 32;
/** Drawings a second at half the rate, at the least. */
const LEAST_HALF_RATE = 28;
/** How many times as fast frames come after a step that helps, at the least. */
const CLEARLY_FASTER = 1.15;
/** Part of the frames of a second that take about as long as its middle one, from which they come evenly. */
const EVEN_SHARE = 0.85;
/** How far a frame may be from the middle one to count as that, as a part of it. */
const EVEN_SPREAD = 0.25;

/** Times are in ms. */
const SPELL = 1000;
/** Spells a verdict takes: the middle one of these counts, so that one hiccup changes none. */
const SPELLS = 3;
/** A frame that takes longer than this is no late frame: the page was hidden or busy with something else. */
const LONGEST_FRAME = 500;
/** What is left out of account: after loading, after the conditions change or the page comes back, and after a step. */
const SETTLE_LOADED = 3000;
const SETTLE_CHANGED = 2000;
const SETTLE_STEPPED = 500;
/** How long to wait before a step is tried again. Each try in vain doubles it, up to the longest. */
const FIRST_WAIT = 60_000;
const LONGEST_WAIT = 16 * 60_000;
/** Part of the wait up that is left where the conditions have changed. */
const CHANGED_WAIT_SHARE = 1 / 4;

/** A second or so of frames. */
interface Spell {
  /** Frames a second. */
  readonly rate: number;
  readonly isEven: boolean;
}

/** A step that did not help. */
interface VainStep {
  readonly retryAt: number;
  /** Whether the conditions have changed since. */
  isStale: boolean;
}

/**
 * Decides with how much effort the world is drawn, from the times of its frames.
 * It starts at full effort and stays there while frames come in time. Where they
 * come late for some seconds it takes one step down, watches, and takes it back
 * unless they then come clearly faster; a step taken back is not tried again
 * before the conditions have changed. Now and then it tries a step up. The rules
 * are in `docs/specs/apps/ecosystem-sim.md` ("Drawing on Slow Machines").
 *
 * Call {@link addFrame} before each drawing and draw by {@link effort}.
 */
export class DrawingSteps {
  private readonly taken: Step[] = [];
  private readonly vain = new Map<Step, VainStep>();
  private vainWait = FIRST_WAIT;
  /** The step under trial, already taken or let go of, and the frame rate before it. */
  private trial?: { readonly step: Step; readonly direction: "down" | "up"; readonly rateBefore: number };
  private upWait = FIRST_WAIT;
  private lastMoveAt = 0;
  private upAt = Number.POSITIVE_INFINITY;
  /** Whether a step up has been tried since the last step down. */
  private hasGoneUp = false;

  private conditions?: DrawingConditions;
  private lastFrameAt = Number.NEGATIVE_INFINITY;
  private settledAt = 0;
  private frames: number[] = [];
  private spells: Spell[] = [];

  get effort(): DrawingEffort {
    const densities = this.taken.map((step) => STEP_DENSITY[step] ?? Number.POSITIVE_INFINITY);
    return { mostDensity: Math.min(...densities), isHalfRate: this.taken.includes("half rate") };
  }

  /**
   * Take account of a frame about to be drawn at `time`, the clock time in ms.
   * `conditions` is undefined while the world is loading.
   */
  addFrame(time: number, conditions: DrawingConditions | undefined): void {
    const frame = time - this.lastFrameAt;
    this.lastFrameAt = time;
    if (!conditions) {
      this.settle(time + SETTLE_LOADED);
      return;
    }
    if (conditions.density !== this.conditions?.density || conditions.load !== this.conditions.load) {
      this.conditions = conditions;
      this.meetNewConditions(time);
    }
    if (frame > LONGEST_FRAME) this.settle(time + SETTLE_CHANGED);
    if (time < this.settledAt) return;

    this.frames.push(frame);
    const length = this.frames.reduce((sum, each) => sum + each, 0);
    if (length < SPELL) return;
    this.spells.push({ rate: (1000 * this.frames.length) / length, isEven: isEven(this.frames) });
    this.frames = [];
    if (this.spells.length > SPELLS) this.spells.shift();
    if (this.spells.length === SPELLS) this.judge(time);
  }

  /** Leave out of account what comes before `until`, and what has been measured so far. */
  private settle(until: number): void {
    this.settledAt = Math.max(this.settledAt, until);
    this.frames = [];
    this.spells = [];
  }

  private meetNewConditions(time: number): void {
    this.settle(time + SETTLE_CHANGED);
    for (const step of this.vain.values()) step.isStale = true;
    this.upAt = Math.min(this.upAt, this.lastMoveAt + this.upWait * CHANGED_WAIT_SHARE);
    // The rate before the step says nothing now.
    if (this.trial?.direction === "down") this.taken.pop();
    this.trial = undefined;
  }

  /** Decide on the last {@link SPELLS} spells. */
  private judge(time: number): void {
    const rate = this.spells.map((spell) => spell.rate).sort((a, b) => a - b)[Math.floor(SPELLS / 2)]!;
    const areEven = this.spells.filter((spell) => spell.isEven).length > SPELLS / 2;
    const isInTime = this.effort.isHalfRate ? areEven && rate >= LEAST_HALF_RATE : rate >= LATE_RATE;

    if (this.trial) {
      const { step, direction, rateBefore } = this.trial;
      this.trial = undefined;
      if (direction === "up") {
        if (isInTime) this.stay(time, `it keeps up without ${step}`, rate);
        else this.stepDown(time, step, rate);
        return;
      }
      const helps = step === "half rate" ? isInTime : rate >= CLEARLY_FASTER * rateBefore;
      if (helps) this.stay(time, `${step} helps`, rate);
      else this.takeBack(time, step, rate);
      return;
    }

    if (isInTime) {
      if (time >= this.upAt && this.taken.length > 0) this.stepUp(time, rate);
      return;
    }
    if (!this.spells.every((spell) => spell.rate < LATE_RATE)) return;
    const next = STEPS.find((step) => this.isWorthTrying(step, time, rate, areEven));
    if (!next) return;
    this.trial = { step: next, direction: "down", rateBefore: rate };
    this.stepDown(time, next, rate);
  }

  private isWorthTrying(step: Step, time: number, rate: number, areEven: boolean): boolean {
    if (this.taken.includes(step)) return false;
    const vain = this.vain.get(step);
    if (vain && !(vain.isStale && time >= vain.retryAt)) return false;
    const density = STEP_DENSITY[step];
    if (density === undefined) return rate > HALF_RATE_WORTH && !areEven;
    return Math.min(this.conditions!.density, this.effort.mostDensity) > LEAST_REDUCTION * density;
  }

  private stepDown(time: number, step: Step, rate: number): void {
    if (this.hasGoneUp) this.upWait = Math.min(2 * this.upWait, LONGEST_WAIT);
    this.hasGoneUp = false;
    this.taken.push(step);
    this.move(time, `down: ${step}`, rate);
  }

  private stepUp(time: number, rate: number): void {
    const step = this.taken.pop()!;
    this.trial = { step, direction: "up", rateBefore: rate };
    this.hasGoneUp = true;
    this.move(time, `up: without ${step}`, rate);
  }

  private takeBack(time: number, step: Step, rate: number): void {
    this.taken.pop();
    // Where fewer pixels do not help, still fewer do not either.
    const alike = STEPS.filter((other) => other === step || (STEP_DENSITY[step] && STEP_DENSITY[other]));
    for (const other of alike) this.vain.set(other, { retryAt: time + this.vainWait, isStale: false });
    this.vainWait = Math.min(2 * this.vainWait, LONGEST_WAIT);
    this.move(time, `back: ${step} does not help`, rate);
  }

  private move(time: number, what: string, rate: number): void {
    this.lastMoveAt = time;
    this.upAt = time + this.upWait;
    this.settle(time + SETTLE_STEPPED);
    this.report(what, rate);
  }

  /** Stay with the step tried. What has been measured holds for the next. */
  private stay(time: number, reason: string, rate: number): void {
    this.upAt = time + this.upWait;
    this.report(`stays: ${reason}`, rate);
  }

  private report(what: string, rate: number): void {
    logger.debug(`[drawing] ${what}, at ${rate.toFixed(0)} frames a second`, this.effort);
  }
}

/** Whether nearly all of `frames`, in ms, take about as long as the middle one. */
function isEven(frames: readonly number[]): boolean {
  const middle = [...frames].sort((a, b) => a - b)[Math.floor(frames.length / 2)]!;
  const alike = frames.filter((frame) => Math.abs(frame - middle) <= EVEN_SPREAD * middle);
  return alike.length >= EVEN_SHARE * frames.length;
}

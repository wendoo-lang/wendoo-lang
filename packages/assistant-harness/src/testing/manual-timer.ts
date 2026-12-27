import type { Timer } from "../timer.js";

/** A clock that moves only when told to. Pass {@link ManualTimer.timer} where a {@link Timer} is asked for. */
export class ManualTimer {
  private now = 0;
  private readonly waiting = new Set<{ readonly at: number; readonly callback: () => void }>();

  readonly timer: Timer = (ms, callback) => {
    const entry = { at: this.now + ms, callback };
    this.waiting.add(entry);
    return { cancel: () => void this.waiting.delete(entry) };
  };

  /** Move the clock by `ms`, running every callback that falls due, earliest first. */
  advance(ms: number): void {
    this.now += ms;
    const due = [...this.waiting].filter((entry) => entry.at <= this.now).sort((a, b) => a.at - b.at);
    for (const entry of due) if (this.waiting.delete(entry)) entry.callback();
  }
}

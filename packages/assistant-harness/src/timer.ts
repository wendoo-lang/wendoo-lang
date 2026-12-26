/** A callback waiting on a {@link Timer}. */
export interface TimerHandle {
  /** Drop the callback. Does nothing once it has run. */
  cancel(): void;
}

/** Runs `callback` once, `ms` milliseconds from now, unless it is cancelled first. */
export type Timer = (ms: number, callback: () => void) => TimerHandle;

/** Resolves after `ms` milliseconds on `timer`, or as soon as `signal` aborts. */
export function wait(ms: number, timer: Timer, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => {
      handle.cancel();
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const handle = timer(ms, finish);
    signal.addEventListener("abort", finish, { once: true });
  });
}

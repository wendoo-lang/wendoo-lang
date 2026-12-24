/** The titles of the rows `fake-worker.ts` knows, by what the process that runs one does. */
export const FAKE_ROWS = {
  /** Writes the outcome of the row: a value whose text is the row's index and the process id. */
  ends: "ends",
  /** Exits with `FAKE_EXIT_CODE` in the row. */
  exits: "exits",
  /** Is ended in the row by `FAKE_SIGNAL`. */
  isKilled: "is killed",
  /** Never ends the row. */
  hangs: "hangs",
  /** Throws before it writes a line, when it is the first row the process is given. */
  failsBefore: "fails before",
} as const;

/** The exit code of a process that runs an `exits` row. */
export const FAKE_EXIT_CODE = 7;

/** The signal that ends a process that runs an `isKilled` row. */
export const FAKE_SIGNAL = "SIGTERM";

/** The path of `@wendoo/core` the fake worker reports. It is outside the repository, and nothing is there. */
export const FAKE_CORE_PATH = "/nowhere/core";

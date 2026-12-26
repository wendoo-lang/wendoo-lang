/**
 * How `runSetOnSide` runs the rows of a set in processes, with
 * `__fixtures__/fake-worker.ts` in place of `run-set.ts`: which outcome a row
 * has whose process does not end it, and that every other row runs. Then when
 * `sideRunOf` runs the rows and when it uses the results an earlier run kept.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { FAKE_CORE_PATH, FAKE_EXIT_CODE, FAKE_ROWS, FAKE_SIGNAL } from "./__fixtures__/fake-rows.js";
import type { RowOutcome } from "./outcome.js";
import { type RunOptions, runSetOnSide, type Side, type SideRun, sideRunOf } from "./sides.js";

const { ends, exits, isKilled, hangs, failsBefore } = FAKE_ROWS;

const WORKER = fileURLToPath(new URL("./__fixtures__/fake-worker.ts", import.meta.url));
/** The worker is given by its path, so nothing is read from the source folder. */
const SIDE: Side = { label: "fake side", sourceDir: "/nowhere" };
const LIMIT_SECONDS = 1;

/** The three ways to share the rows among processes. */
const ONE_PROCESS: RunOptions = { limitSeconds: LIMIT_SECONDS, fresh: false, jobs: 1 };
const THREE_PROCESSES: RunOptions = { limitSeconds: LIMIT_SECONDS, fresh: false, jobs: 3 };
const PROCESS_PER_ROW: RunOptions = { limitSeconds: LIMIT_SECONDS, fresh: true, jobs: 3 };

let workDir: string;
before(() => {
  workDir = mkdtempSync(join(tmpdir(), "compare-sides-"));
});
after(() => {
  rmSync(workDir, { recursive: true });
});

function run(titles: readonly string[], options: RunOptions): Promise<SideRun> {
  const rows = titles.map((title) => ({ title, body: "return 1;" }));
  return runSetOnSide(SIDE, rows, workDir, "fake", options, WORKER);
}

/** The row index and the process id a row that ends gives. */
function endedRow({ end }: RowOutcome): { index: number; pid: string } {
  assert.ok(end.kind === "value", JSON.stringify(end));
  const [index, pid] = end.text.split(" ");
  return { index: Number(index), pid };
}

describe("comparison: a set whose rows all end", () => {
  const cases: [string, RunOptions, number[]][] = [
    // For each row, the first row that ran in the same process.
    ["one process", ONE_PROCESS, [0, 0, 0, 0, 0, 0, 0]],
    ["three processes that share the rows", THREE_PROCESSES, [0, 0, 0, 3, 3, 3, 6]],
    ["a process for each row", PROCESS_PER_ROW, [0, 1, 2, 3, 4, 5, 6]],
  ];
  for (const [title, options, sharedWith] of cases) {
    test(title, async () => {
      const { outcomes } = await run(new Array(7).fill(ends), options);
      const values = outcomes.map(endedRow);
      assert.deepEqual(
        values.map(({ index }) => index),
        [0, 1, 2, 3, 4, 5, 6]
      );
      const pids = values.map(({ pid }) => pid);
      assert.deepEqual(
        pids.map((pid) => pids.indexOf(pid)),
        sharedWith
      );
    });
  }

  test("the build is what the worker's first line says", async () => {
    const { side, verified, core } = await run([ends], ONE_PROCESS);
    assert.equal(side, SIDE);
    assert.equal(verified, true);
    // The path is given relative to the repository.
    assert.ok(core.includes(FAKE_CORE_PATH.slice(1)), core);
  });
});

describe("comparison: a row that does not end", () => {
  const modes: [string, RunOptions][] = [
    ["one process", ONE_PROCESS],
    ["three processes that share the rows", THREE_PROCESSES],
    ["a process for each row", PROCESS_PER_ROW],
  ];
  /** Asserts that rows 0 and 2 ended, and returns how row 1, which stands between them, did. */
  async function endOfMiddleRow(title: string, options: RunOptions): Promise<RowOutcome["end"]> {
    const { outcomes } = await run([ends, title, ends], options);
    assert.equal(outcomes.length, 3);
    assert.equal(endedRow(outcomes[0]).index, 0);
    assert.equal(endedRow(outcomes[2]).index, 2);
    return outcomes[1].end;
  }

  for (const [mode, options] of modes) {
    test(`${mode}: a process that exits in a row`, async () => {
      const end = await endOfMiddleRow(exits, options);
      assert.ok(end.kind === "died", JSON.stringify(end));
      assert.match(end.message, new RegExp(`\\b${FAKE_EXIT_CODE}\\b`));
    });

    test(`${mode}: a process a signal ends in a row`, async () => {
      const end = await endOfMiddleRow(isKilled, options);
      assert.ok(end.kind === "died", JSON.stringify(end));
      assert.match(end.message, new RegExp(`\\b${FAKE_SIGNAL}\\b`));
    });

    test(`${mode}: a row that outlasts the limit`, async () => {
      assert.deepEqual(await endOfMiddleRow(hangs, options), { kind: "stopped", seconds: LIMIT_SECONDS });
    });
  }
});

describe("comparison: the files of a run", () => {
  test("no result file of a process is left, also of one that ends in a row", async () => {
    await run([ends, exits, ends], PROCESS_PER_ROW);
    assert.deepEqual(
      readdirSync(workDir).filter((file) => file.endsWith(".jsonl")),
      []
    );
  });
});

describe("comparison: a worker that fails before it starts a row", () => {
  // The compiler does not fit the harness then, which is no outcome of a row.
  test("the run throws", async () => {
    await assert.rejects(run([failsBefore, ends], ONE_PROCESS), (error: Error) => error.message.includes(SIDE.label));
  });
});

/**
 * A row that ends gives the id of the process that ran it, so two runs with
 * the same outcomes are one run and its kept results, and a run that starts
 * processes of its own has other outcomes.
 */
describe("comparison: the kept results of a side", () => {
  const KEPT_SIDE: Side = { ...SIDE, identity: "a build" };

  interface Asked {
    side: Side;
    titles: readonly string[];
    options: RunOptions;
    harness: string;
  }
  const ASKED: Asked = { side: KEPT_SIDE, titles: [ends, ends], options: ONE_PROCESS, harness: "a harness" };

  /** Asks for the results of `ASKED` with `changes`, kept in `resultsDir`. */
  function ask(resultsDir: string, changes: Partial<Asked> = {}): Promise<SideRun> {
    const { side, titles, options, harness } = { ...ASKED, ...changes };
    const rows = titles.map((title) => ({ title, body: "return 1;" }));
    return sideRunOf(side, rows, workDir, "kept", options, { script: WORKER, harness, resultsDir });
  }

  /** A folder without kept results. */
  function emptyResultsDir(): string {
    return mkdtempSync(join(workDir, "results-"));
  }

  function assertRanAgain(earlier: SideRun, later: SideRun): void {
    assert.equal(later.fromEarlierRun, false);
    assert.notEqual(endedRow(later.outcomes[0]).pid, endedRow(earlier.outcomes[0]).pid);
  }

  const same: [string, Partial<Asked>][] = [
    ["the same rows on the same side", {}],
    ["another number of processes at a time", { options: THREE_PROCESSES }],
    ["another label of the same build", { side: { ...KEPT_SIDE, label: "another label" } }],
  ];
  for (const [title, changes] of same) {
    test(`${title}: the results are the kept ones`, async () => {
      const dir = emptyResultsDir();
      const earlier = await ask(dir);
      const later = await ask(dir, changes);
      assert.equal(earlier.fromEarlierRun, false);
      assert.deepEqual(later, { ...earlier, side: changes.side ?? KEPT_SIDE, fromEarlierRun: true });
    });
  }

  const other: [string, Partial<Asked>][] = [
    ["other rows", { titles: [ends, ends, ends] }],
    ["another limit", { options: { ...ONE_PROCESS, limitSeconds: LIMIT_SECONDS + 1 } }],
    ["a process for each row", { options: { ...ONE_PROCESS, fresh: true } }],
    ["another build", { side: { ...KEPT_SIDE, identity: "another build" } }],
    ["another harness", { harness: "another harness" }],
  ];
  for (const [title, changes] of other) {
    test(`${title}: the rows run again`, async () => {
      const dir = emptyResultsDir();
      assertRanAgain(await ask(dir), await ask(dir, changes));
    });
  }

  const unkept: [string, Partial<Asked>][] = [
    ["a row that is stopped", { titles: [ends, hangs] }],
    ["a row that died", { titles: [ends, exits] }],
    ["a side without an identity", { side: SIDE }],
  ];
  for (const [title, changes] of unkept) {
    test(`${title}: the rows run every time`, async () => {
      const dir = emptyResultsDir();
      assertRanAgain(await ask(dir, changes), await ask(dir, changes));
      assert.deepEqual(readdirSync(dir), []);
    });
  }

  const invalid: [string, string][] = [
    ["is cut short", '{"core":"'],
    ["is no object", "null"],
    ["has no results", "{}"],
    [
      "has the outcome of one row for two",
      '{"core":"","verified":true,"outcomes":[{"end":{"kind":"value"}}],"listings":{}}',
    ],
    ["has a row without an outcome", '{"core":"","verified":true,"outcomes":[null,null],"listings":{}}'],
  ];
  for (const [title, content] of invalid) {
    test(`a kept file that ${title}: the rows run again and are kept`, async () => {
      const dir = emptyResultsDir();
      const earlier = await ask(dir);
      const files = readdirSync(dir);
      assert.equal(files.length, 1);
      writeFileSync(join(dir, files[0]), content);
      const later = await ask(dir);
      assertRanAgain(earlier, later);
      assert.deepEqual((await ask(dir)).outcomes, later.outcomes);
    });
  }
});

import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readSpent, Spending } from "./spending";
import { resultsFolder } from "./test-only-results-folder";

test("what one invocation spent counts against the limit of the next", (context) => {
  const path = join(resultsFolder(context), "spending.jsonl");
  const first = new Spending(path, 10);
  first.reserve(5, "a")!.settle(4);
  first.release();

  const second = new Spending(path, 10);
  assert.equal(second.spent, 4);
  assert.equal(second.reserve(7, "b"), undefined);
  assert.ok(second.reserve(6, "b"));
  second.release();
});

test("a call whose process ended before it settled counts at all it set aside", (context) => {
  const path = join(resultsFolder(context), "spending.jsonl");
  const killed = new Spending(path, 10);
  killed.reserve(3, "a");
  killed.release();

  assert.equal(readSpent(path), 3);
});

test("reservations that are open together never pass the limit, and a settled one gives back what it did not use", (context) => {
  const spending = new Spending(join(resultsFolder(context), "spending.jsonl"), 10);
  const first = spending.reserve(6, "a")!;
  assert.ok(spending.reserve(4, "b"));
  assert.equal(spending.reserve(1, "c"), undefined);

  first.settle(2);
  first.settle(9);
  assert.equal(spending.spent, 2);
  assert.ok(spending.reserve(4, "c"));
  assert.equal(spending.reserve(1, "d"), undefined);
  spending.release();
});

test("one process at a time spends", (context) => {
  const path = join(resultsFolder(context), "spending.jsonl");
  const first = new Spending(path, 10);
  assert.throws(() => new Spending(path, 10));
  first.release();
  new Spending(path, 10).release();
});

test("a spending file that cannot be read whole stops the spending", (context) => {
  const path = join(resultsFolder(context), "spending.jsonl");
  const before = new Spending(path, 10);
  before.reserve(1, "a");
  before.release();
  appendFileSync(path, '{"id":"b","rese');
  assert.throws(() => new Spending(path, 10));

  writeFileSync(path, '{"id":"b","cost":-4}\n');
  assert.throws(() => new Spending(path, 10));
});

test("once closed, no call starts and those under way still settle", async (context) => {
  const spending = new Spending(join(resultsFolder(context), "spending.jsonl"), 10);
  const underWay = spending.reserve(2, "a")!;
  const changed = spending.changed();
  spending.close();
  await changed;

  assert.equal(spending.reserve(1, "b"), undefined);
  underWay.settle(1);
  assert.equal(spending.spent, 1);
  spending.release();
});

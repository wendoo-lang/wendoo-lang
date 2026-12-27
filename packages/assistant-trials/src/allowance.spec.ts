import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { allowancePath, readAllowance } from "./allowance";
import { resultsFolder } from "./test-only-results-folder";

test("nothing is allowed without a file, nor on a vendor the file does not name", (context) => {
  const resultsDir = resultsFolder(context);
  assert.deepEqual(readAllowance(resultsDir), { anthropic: 0, openai: 0, huggingface: 0 });
  writeFileSync(allowancePath(resultsDir), '{ "anthropic": 2.5 }');
  assert.deepEqual(readAllowance(resultsDir), { anthropic: 2.5, openai: 0, huggingface: 0 });
});

test("a file that holds anything but dollars by vendor is refused", (context) => {
  const resultsDir = resultsFolder(context);
  for (const written of ["", "5", "null", "[5]", '{"claude":5}', '{"anthropic":"5"}', '{"anthropic":-1}']) {
    writeFileSync(allowancePath(resultsDir), written);
    assert.throws(() => readAllowance(resultsDir), written);
  }
});

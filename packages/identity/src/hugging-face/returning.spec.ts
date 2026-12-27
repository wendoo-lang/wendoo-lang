import assert from "node:assert/strict";
import { test } from "node:test";
import { signInAnswerIn } from "./returning.js";

const cases: [string, string, ReturnType<typeof signInAnswerIn>][] = [
  ["a code", "?code=c&state=s", { kind: "answer", state: "s", code: "c", error: undefined }],
  [
    "a refusal",
    "?error=access_denied&error_description=No&state=s",
    { kind: "answer", state: "s", code: undefined, error: "access_denied" },
  ],
  ["nothing, for a page opened by hand", "", undefined],
  ["nothing, for an answer that names no attempt", "?code=c", undefined],
  ["nothing, for a state alone", "?state=s", undefined],
];

for (const [what, query, expected] of cases) {
  test(`an address holding "${query}" gives ${what}`, () => {
    assert.deepEqual(signInAnswerIn(query), expected);
  });
}

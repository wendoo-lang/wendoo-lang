import assert from "node:assert/strict";
import { test } from "node:test";
import { type AssistantNews, assistantNews } from "./use-assistant-news";

const cases: readonly (readonly [string, string | undefined, boolean, AssistantNews | undefined])[] = [
  ["runs", undefined, false, "working"],
  ["has finished", "finished", false, "answered"],
  ["could not be finished", "gave-up", false, "answered"],
  ["has failed", "failed", false, "answered"],
  ["was seen to end", "finished", true, undefined],
  // The person's own doing, which they need not be told of.
  ["was stopped", "stopped", false, undefined],
  ["ended by an edit of the person's", "person-took-over", false, undefined],
];
for (const [name, kind, isSeen, news] of cases) {
  test(`a turn that ${name} is ${news ? `news: ${news}` : "no news"}`, () => {
    const turn = { id: "2", ...(kind === undefined ? {} : { ending: { kind } }) };
    assert.equal(assistantNews(turn, new Set(isSeen ? ["1", "2"] : ["1"])), news);
  });
}

test("a conversation without a turn has no news", () => {
  assert.equal(assistantNews(undefined, new Set()), undefined);
});

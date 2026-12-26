import assert from "node:assert/strict";
import { test } from "node:test";
import { neededContextLength } from "@wendoo/assistant-harness";
import type { ServedModel } from "@wendoo/assistant-providers";
import { contextAdvice, offeredModels } from "./served-models";

test("a model is offered unless it is known not to call tools", () => {
  const models: ServedModel[] = [
    { id: "calls", callsTools: true },
    { id: "talks", callsTools: false },
    { id: "unsaid" },
  ];
  assert.deepEqual(
    offeredModels(models).map(({ id }) => id),
    ["calls", "unsaid"]
  );
});

test("a model is advised on for the context it has, unless that is enough", () => {
  const cases: readonly (readonly [number | undefined, number | undefined, string | undefined])[] = [
    [neededContextLength, undefined, undefined],
    [neededContextLength - 1, undefined, "too-short"],
    [4_096, 131_072, "too-short"],
    [undefined, 131_072, "unknown"],
    [undefined, undefined, "unknown"],
    [8_192, 8_192, "never-enough"],
    [undefined, 8_192, "never-enough"],
  ];
  for (const [contextLength, maxContextLength, advice] of cases) {
    const model = {
      id: "m",
      ...(contextLength === undefined ? {} : { contextLength }),
      ...(maxContextLength === undefined ? {} : { maxContextLength }),
    };
    assert.equal(contextAdvice(model), advice, JSON.stringify(model));
  }
});

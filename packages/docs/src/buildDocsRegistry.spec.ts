import assert from "node:assert/strict";
import { test } from "node:test";
import { coreConceptDocs } from "@wendoo/core/docs";
import { buildDocsRegistry } from "./buildDocsRegistry";

test("a leading concept comes before every core concept", () => {
  const registry = buildDocsRegistry({
    leadingConcepts: [{ id: "app-intro", title: "", tags: [], content: "" }],
  });
  assert.deepEqual([...registry.concepts.keys()], ["app-intro", ...coreConceptDocs.map((meta) => meta.id)]);
});

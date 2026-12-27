import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readProject } from "@wendoo/assistant-bridge";
import { allRequestsOf, problemsOf } from "@wendoo/assistant-trials";
import { ARCHETYPES } from "@/brain/archetypes";
import { ecosimTrials } from "./trials";

const { shelf } = ecosimTrials;
const requests = allRequestsOf(ecosimTrials);

test("the requests have names of their own", () => {
  assert.equal(new Set(requests.map(({ name }) => name)).size, requests.length);
});

// The assistant tells from the name which kind of creature it edits.
test("a starting brain has the name its creature's brain has in the app", () => {
  const names = (["empty", "wanderer", "daily-life", "herbivore", "carnivore", "plant"] as const).map(
    (brain) => readProject(shelf.open(brain)).brainName
  );
  const { carnivore, herbivore, plant } = ARCHETYPES;
  assert.deepEqual(
    names,
    [herbivore, herbivore, herbivore, herbivore, carnivore, plant].map((archetype) => archetype!.brainName)
  );
});

// One test for each entry of the lists a person writes in requests.ts and the *-requests.ts files beside it.
describe("a request starts from a brain that runs, and expects tiles and rules that exist", () => {
  for (const request of requests) {
    test(request.name, () => {
      assert.deepEqual(problemsOf(request, shelf), []);
    });
  }
});

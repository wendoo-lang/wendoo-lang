import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compileBrain, findTile, readProject, tileCatalogsOf } from "@wendoo/assistant-bridge";
import { numberedRules } from "./brain-rules";
import { allRequests as requests } from "./requests";
import { BrainShelf } from "./starting-brains";

const shelf = new BrainShelf();

test("the requests have names of their own, fit for a file name", () => {
  assert.equal(new Set(requests.map(({ name }) => name)).size, requests.length);
  for (const { name } of requests) assert.match(name, /^[a-z]+(-[a-z]+)*$/);
});

// One test for each entry of the list in requests.ts, and harder-requests.ts, which a person writes.
describe("a request starts from a brain that runs, and expects tiles and rules that exist", () => {
  for (const { brain, expect, name, says } of requests) {
    test(name, () => {
      const workspace = shelf.open(brain);
      assert.ok(compileBrain(workspace).ok);
      assert.ok(says.length > 0 && says.every((text) => text.trim() !== ""));

      const catalogs = tileCatalogsOf(workspace.catalogs);
      for (const tileId of [...(expect?.appear ?? []).flat(), ...(expect?.gone ?? [])]) {
        assert.ok(findTile(catalogs, tileId), tileId);
      }
      const numbers = numberedRules(readProject(workspace)).map(({ number }) => number);
      for (const number of expect?.onlyRules ?? []) assert.ok(numbers.includes(number), `rule ${number}`);
    });
  }
});

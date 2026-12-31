import assert from "node:assert/strict";
import { test } from "node:test";
import { freeProjectName, nextProjectName } from "@wendoo/app-host";

test("a new project takes the smallest number no other project has", () => {
  assert.equal(nextProjectName([]), "Project 1");
  assert.equal(nextProjectName(["Project 1", "Forest", "Project 3"]), "Project 2");
  assert.equal(nextProjectName(["Project 2", "Project 1"]), "Project 3");
});

test("a copy takes the name itself, else the smallest number from 2 no other project has", () => {
  assert.equal(freeProjectName("Meadow", ["Project 1"]), "Meadow");
  assert.equal(freeProjectName("Meadow", ["Meadow"]), "Meadow 2");
  assert.equal(freeProjectName("Meadow", ["Meadow", "Meadow 2", "Meadow 4"]), "Meadow 3");
  assert.equal(freeProjectName("Meadow", ["Meadow 2"]), "Meadow");
});

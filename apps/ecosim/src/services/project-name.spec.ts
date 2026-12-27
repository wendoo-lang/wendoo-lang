import assert from "node:assert/strict";
import { test } from "node:test";
import { nextProjectName } from "./project-name";

test("a new project takes the smallest number no other project has", () => {
  assert.equal(nextProjectName([]), "Project 1");
  assert.equal(nextProjectName(["Project 1", "Forest", "Project 3"]), "Project 2");
  assert.equal(nextProjectName(["Project 2", "Project 1"]), "Project 3");
});

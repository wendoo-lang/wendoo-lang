import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ProjectRule, ProjectView } from "@wendoo/assistant-bridge";
import type { Expectations } from "./expectations";
import { checkExpectations } from "./expectations";

function rule(ruleId: string, when: string, does: string, ...children: readonly ProjectRule[]): ProjectRule {
  const tiles = (ids: string) =>
    ids
      .split(" ")
      .filter(Boolean)
      .map((tileId) => ({ tileId, label: tileId }));
  return { ruleId, when: tiles(when), do: tiles(does), children };
}

function brain(...rules: readonly ProjectRule[]): ProjectView {
  // The editor keeps a blank rule at the end of a page.
  return {
    brainName: "b",
    pages: [{ pageId: "p", pageIndex: 0, name: "Page", rules: [...rules, rule("blank", "", "")] }],
  };
}

const start = brain(rule("a", "see plant", "move", rule("a1", "", "say")), rule("b", "", "wander"));
/** Rule 1.1 went, rule 2 changed, and the blank rule was filled in. */
const end: ProjectView = {
  ...start,
  pages: [
    {
      ...start.pages[0]!,
      rules: [rule("a", "see plant", "move"), rule("b", "", "wander slowly"), rule("blank", "bump", "eat")],
    },
  ],
};

/** The first two rules changed places and kept their ids, as a rule that is moved does. */
const moved = brain(rule("b", "", "wander"), rule("a", "see plant", "move", rule("a1", "", "say")));
/** The same order, made by deleting the first rule and writing it anew. */
const rebuilt = brain(rule("b", "", "wander"), rule("c", "see plant", "move", rule("c1", "", "say")));

describe("an expectation of the brain a run ends with", () => {
  const cases: readonly { readonly expect: Expectations; readonly held: boolean; readonly after?: ProjectView }[] = [
    { expect: { changes: true }, held: true },
    { expect: { changes: true }, after: start, held: false },
    { expect: { changes: false }, held: false },
    { expect: { changes: false }, after: start, held: true },
    { expect: { appear: ["eat", ["avoid", "slowly"]] }, held: true },
    { expect: { appear: ["eat", ["avoid", "shoot"]] }, held: false },
    { expect: { gone: ["say"] }, held: true },
    { expect: { gone: ["say", "wander"] }, held: false },
    { expect: { atMostRules: 3 }, held: true },
    { expect: { atMostRules: 2 }, held: false },
    { expect: { onlyRules: ["1.1", "2"] }, held: true },
    { expect: { onlyRules: ["2"] }, held: false },
    { expect: { changes: true }, after: moved, held: true },
    { expect: { changes: false }, after: moved, held: false },
    { expect: { onlyRules: [] }, after: moved, held: true },
    { expect: { order: [["wander", "see"]] }, after: moved, held: true },
    { expect: { order: [["wander", "see"]] }, after: rebuilt, held: true },
    { expect: { order: [["wander", "see"]] }, after: start, held: false },
    { expect: { order: [["see", "wander"]] }, after: start, held: true },
    // A second copy left at the old place is above "see" as well as below it.
    {
      expect: { order: [["wander", "see"]] },
      after: brain(...moved.pages[0]!.rules, rule("d", "", "wander")),
      held: false,
    },
    { expect: { order: [["wander", "shoot"]] }, after: moved, held: false },
  ];
  const brainNames = new Map([
    [start, "the same brain"],
    [end, "the changed brain"],
    [moved, "a brain with a rule moved"],
    [rebuilt, "a brain with a rule rebuilt elsewhere"],
  ]);
  for (const { after = end, expect, held } of cases) {
    test(`${JSON.stringify(expect)} ${held ? "holds" : "does not hold"} for ${brainNames.get(after) ?? "a brain with a second copy"}`, () => {
      const checks = checkExpectations(expect, start, after);
      assert.deepEqual(
        checks.map((check) => [check.name, check.held]),
        [[Object.keys(expect)[0], held]]
      );
    });
  }

  // The parent rule itself is as it was; its child is a rule of its own.
  test("does not count a rule as changed because a child of it did", () => {
    const after = brain(rule("a", "see plant", "move", rule("a1", "", "say loudly")), rule("b", "", "wander"));
    assert.deepEqual(
      checkExpectations({ onlyRules: ["1.1"], atMostRules: 1 }, start, after).map(({ held }) => held),
      [true, true]
    );
  });
});

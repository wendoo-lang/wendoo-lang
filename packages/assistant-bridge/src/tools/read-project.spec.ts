import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { createTargetAdapter } from "../testing/index.js";
import type { ProposalAccepted } from "./propose-edit.js";
import { proposeEdit, proposeEditBatch } from "./propose-edit.js";
import type { ProjectRule } from "./read-project.js";
import { readProject } from "./read-project.js";
import { createAuthoringWorkspace, locateRules } from "./workspace.js";

/**
 * A rule's comment is no part of what the model reads: the editor does not show
 * it, so a model told of it would speak of text the person cannot see.
 */
describe("a rule's comment stays out of what the model reads", () => {
  test("neither the project nor an edit of the rule carries its text", () => {
    const ws = createAuthoringWorkspace(createTargetAdapter(), "fake brain");
    const { rule, ruleId } = locateRules(ws.brainDef)[0]!;
    rule.setComment("COMMENT-TEXT");

    const edit = proposeEdit(ws, {
      op: "placeTile",
      ruleId,
      side: "when",
      tileId: "tile.sensor->sensor.fake.signal",
    }) as ProposalAccepted;

    assert.equal(rule.comment(), "COMMENT-TEXT", "the rule still holds its comment");
    assert.equal(edit.rule?.ruleId, ruleId, "the edit reports the rule");
    assert.ok(!JSON.stringify(edit).includes("COMMENT-TEXT"), "the edit leaves the comment out");
    assert.ok(!JSON.stringify(readProject(ws)).includes("COMMENT-TEXT"), "the project leaves the comment out");
  });
});

/** A rule's place as the model reads it: its line, the line it stands under, and the places of its children. */
type Place = readonly [line: number | undefined, under: number | undefined, children: readonly Place[]];

function placesOf(rules: readonly ProjectRule[]): Place[] {
  return rules.map(({ line, under, children }) => [line, under, placesOf(children)]);
}

describe("a rule is read with the number the editor shows for it", () => {
  /**
   * Two pages. The first holds a rule with two children, the second of which
   * has a child of its own, then a rule that stands alone. Every rule is blank.
   */
  function nested() {
    const ws = createAuthoringWorkspace(createTargetAdapter(), "nested brain");
    const page = ws.brainDef.pages().get(0) as BrainPageDef;
    const first = page.children().get(0) as BrainRuleDef;
    first.appendNewRule();
    first.appendNewRule().appendNewRule();
    const alone = page.appendNewRule() as BrainRuleDef;
    proposeEdit(ws, { op: "addPage" });
    return { ws, firstId: first.ruleId(), aloneId: alone.ruleId() };
  }

  test("counts straight down each page, blank and nested rules included", () => {
    const { ws } = nested();

    const pages = readProject(ws).pages.map(({ rules }) => placesOf(rules));

    const first: Place = [
      1,
      undefined,
      [
        [2, 1, []],
        [3, 1, [[4, 3, []]]],
      ],
    ];
    assert.deepEqual(pages, [[first, [5, undefined, []]], [[1, undefined, []]]]);
  });

  test("an edit reports a rule where the edit left it", async () => {
    const { ws, firstId, aloneId } = nested();

    // The new child goes in above the rule the batch's first command names.
    const batch = await proposeEditBatch(ws, {
      op: "batch",
      commands: [
        { op: "placeTile", ruleId: aloneId, side: "when", tileId: "tile.sensor->sensor.fake.signal" },
        { op: "addChildRule", parentRuleId: firstId },
      ],
    });

    assert.ok(batch.ok);
    assert.deepEqual(placesOf(batch.results.map(({ rule }) => rule!)), [
      [6, undefined, []],
      [5, 1, []],
    ]);
  });

  test("an edit reports a rule it removed without a place", () => {
    const { ws, firstId } = nested();

    const { rule } = proposeEdit(ws, { op: "deleteRule", ruleId: firstId }) as ProposalAccepted;

    assert.deepEqual(placesOf([rule!]), [
      [
        undefined,
        undefined,
        [
          [undefined, undefined, []],
          [undefined, undefined, [[undefined, undefined, []]]],
        ],
      ],
    ]);
  });
});

/**
 * Pins where the panel reads the document's places from: how a rule standing on
 * a page is numbered, which rules the standing document places at all, and what
 * showing one records about the person having asked for it.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createAuthoringWorkspace } from "@wendoo/assistant-bridge";
import { createTargetAdapter } from "@wendoo/assistant-bridge/testing";
import type { BrainDef, BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { AddRuleCommand, BrainCommandHistory } from "@wendoo/core/brain/model";
import type { EditedBrain, EditedBrainPlace } from "@wendoo/ui/brain-editor/EditedBrainContext";
import { flattenRules } from "@wendoo/ui/brain-editor/flatten-rules";
import type { EditedBrainWorkspaces } from "../app/edited-brain-workspaces";
import { brainPlacesOf } from "./brain-places";

/** The brain every document in this file belongs to. */
const brainId = "brain-a";

/** One rule of a document: its durable id, and the rules standing under it. */
interface FakeRule {
  readonly ruleId: string;
  readonly children?: readonly FakeRule[];
}

/** The list form core's documents hand their children back in. */
function list<T>(items: readonly T[]): { size: () => number; get: (at: number) => T | undefined } {
  return { size: () => items.length, get: (at: number) => items[at] };
}

/** `rules` as the document holds them, each answering the page it stands on. */
function ruleDefs(rules: readonly FakeRule[], page: unknown): unknown[] {
  return rules.map((rule) => ({
    ruleId: () => rule.ruleId,
    children: () => list(ruleDefs(rule.children ?? [], page)),
    page: () => page,
  }));
}

/**
 * A document standing `pages`, each page named by its id and holding its rules
 * in order. Every page reads its rules as they stand at the moment it is asked,
 * so a document edited after it was built answers with what it holds now.
 */
function documentOf(pages: readonly { readonly pageId: string; readonly rules: readonly FakeRule[] }[]): BrainDef {
  const pageDefs = pages.map((page) => {
    const pageDef: Record<string, unknown> = { pageId: () => page.pageId };
    pageDef.children = () => list(ruleDefs(page.rules, pageDef));
    return pageDef;
  });
  return { id: () => brainId, pages: () => list(pageDefs) } as unknown as BrainDef;
}

/** What one editor stood for a test: the brain it edits, and the places it was asked to show. */
interface Stand {
  readonly edited: EditedBrain;
  readonly workspaces: EditedBrainWorkspaces;
  readonly revealed: EditedBrainPlace[];
  /** Whether each of them was shown as something the person asked to see. */
  readonly asked: (boolean | undefined)[];
  readonly noted: string[];
}

/** Stand `brainDef` as the brain being edited, watching what it is asked to show and to record. */
function standing(brainDef: BrainDef): Stand {
  const revealed: EditedBrainPlace[] = [];
  const asked: Stand["asked"] = [];
  const noted: string[] = [];
  return {
    revealed,
    asked,
    noted,
    edited: {
      brainDef,
      history: undefined as never,
      reveal: (place, isAskedByPerson) => {
        revealed.push(place);
        asked.push(isAskedByPerson);
      },
      takeKeyboard: () => false,
    },
    workspaces: {
      workspaceFor: () => undefined as never,
      setEditedBrain: () => {},
      notePersonInteraction: (named: string) => noted.push(named),
      libraryOffers: undefined,
    },
  };
}

/** Two pages: one holding a rule with a child, the other holding one rule of its own. */
const twoPages = documentOf([
  { pageId: "page-0", rules: [{ ruleId: "rule-a" }, { ruleId: "rule-b", children: [{ ruleId: "rule-c" }] }] },
  { pageId: "page-1", rules: [{ ruleId: "rule-d" }] },
]);

describe("where the document's rules stand", () => {
  test("numbers a page's rules in document order, counting the rules nested under others", () => {
    const stand = standing(twoPages);
    const places = brainPlacesOf(stand.edited, stand.workspaces);

    assert.deepEqual(places?.locateRule("rule-a"), { pageId: "page-0", line: 1 });
    assert.deepEqual(places?.locateRule("rule-b"), { pageId: "page-0", line: 2 });
    assert.deepEqual(places?.locateRule("rule-c"), { pageId: "page-0", line: 3 });
  });

  test("counts each page's rules from the top of that page", () => {
    const stand = standing(twoPages);

    assert.deepEqual(brainPlacesOf(stand.edited, stand.workspaces)?.locateRule("rule-d"), {
      pageId: "page-1",
      line: 1,
    });
  });

  test("places no rule the document does not hold", () => {
    const stand = standing(twoPages);

    assert.equal(brainPlacesOf(stand.edited, stand.workspaces)?.locateRule("rule-gone"), undefined);
  });

  test("tells a page the document holds from one it does not", () => {
    const stand = standing(twoPages);
    const places = brainPlacesOf(stand.edited, stand.workspaces);

    assert.equal(places?.hasPage("page-1"), true);
    assert.equal(places?.hasPage("page-gone"), false);
  });

  test("reads the document afresh, so a rule added since is placed too", () => {
    const rules: FakeRule[] = [{ ruleId: "rule-a" }];
    const stand = standing(documentOf([{ pageId: "page-0", rules }]));
    const places = brainPlacesOf(stand.edited, stand.workspaces);
    assert.equal(places?.locateRule("rule-b"), undefined);

    rules.push({ ruleId: "rule-b" });

    assert.deepEqual(places?.locateRule("rule-b"), { pageId: "page-0", line: 2 });
  });

  test("stands nothing where no editor stands a working copy", () => {
    const stand = standing(twoPages);

    assert.equal(brainPlacesOf(undefined, stand.workspaces), undefined);
  });
});

describe("the numbers the editor shows", () => {
  test("are the ones a rule is placed by, over children, a grandchild, blank rules and a second page", () => {
    const { brainDef } = createAuthoringWorkspace(createTargetAdapter(), "nested brain");
    const first = brainDef.pages().get(0) as BrainPageDef;
    const parent = first.children().get(0) as BrainRuleDef;
    parent.appendNewRule();
    parent.appendNewRule().appendNewRule();
    first.appendNewRule();
    brainDef.appendNewPage();
    const second = brainDef.pages().get(1) as BrainPageDef;
    const stand = standing(brainDef);
    const places = brainPlacesOf(stand.edited, stand.workspaces);

    for (const [page, count] of [
      [first, 5],
      [second, 1],
    ] as const) {
      const shown = flattenRules(page.children().toArray() as BrainRuleDef[]);
      assert.equal(shown.length, count);
      for (const { ruleDef, lineNumber } of shown) {
        assert.deepEqual(places?.locateRule(ruleDef.ruleId()), { pageId: page.pageId(), line: lineNumber });
      }
    }
  });
});

describe("showing a place the person tapped", () => {
  test("shows it through the editor's own reveal", () => {
    const stand = standing(twoPages);

    brainPlacesOf(stand.edited, stand.workspaces)?.reveal({ pageId: "page-0", ruleId: "rule-b" });

    assert.deepEqual(stand.revealed, [{ pageId: "page-0", ruleId: "rule-b" }]);
    assert.deepEqual(stand.asked, [true]);
  });

  test("records the person's own reaching for it, so the view is left alone", () => {
    const stand = standing(twoPages);

    brainPlacesOf(stand.edited, stand.workspaces)?.reveal({ pageId: "page-1" });

    assert.deepEqual(stand.noted, [brainId]);
  });
});

describe("telling of a change to the document", () => {
  test("says so after an edit and after it is undone, until told to stop", () => {
    const { brainDef } = createAuthoringWorkspace(createTargetAdapter(), "edited brain");
    const page = brainDef.pages().get(0) as BrainPageDef;
    const history = new BrainCommandHistory();
    const stand = standing(brainDef);
    const places = brainPlacesOf({ ...stand.edited, history }, stand.workspaces)!;
    const counted: number[] = [];
    const stop = places.onChange(() => counted.push(page.children().size()));

    history.executeCommand(new AddRuleCommand(page));
    history.undo();
    stop();
    history.redo();

    assert.deepEqual(counted, [2, 1]);
  });
});

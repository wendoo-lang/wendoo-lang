/**
 * Pins that a tool's edit batch lands as one entry, taken back in one undo, when
 * a rule is marked in the editor as it replays: what the person asks of the
 * marked rule meanwhile neither joins the batch nor closes nor aborts it, and
 * nor does the page going away, which lets the rule go.
 *
 * Driven through real workspaces over a real command history.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AuthoringWorkspace, ProposeEditInput } from "@wendoo/assistant-bridge";
import { batchReplayStepMs, createAuthoringWorkspace, proposeEditBatch, readProject } from "@wendoo/assistant-bridge";
import { createTargetAdapter } from "@wendoo/assistant-bridge/testing";
import type { BrainEditOrigin, BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainCommandHistory, BrainEditOrigin as EditOrigin } from "@wendoo/core/brain/model";
import { MarkedRuleSteps } from "@wendoo/ui/brain-editor/marked-rule-steps";
import { createEditedBrainWorkspaces } from "./edited-brain-workspaces";

/** Tiles the fake target's brains are authored from. */
const tiles = {
  sensor: "tile.sensor->sensor.fake.signal",
  actuator: "tile.actuator->actuator.fake.emit",
} as const;

/** The batch that adds a page and fills the rule it opens with. */
const kPageBuild: ProposeEditInput[] = [
  { op: "addPage", name: "Night" },
  { op: "placeTiles", ruleId: "#0", side: "when", tileIds: [tiles.sensor] },
  { op: "placeTiles", ruleId: "#0", side: "do", tileIds: [tiles.actuator] },
];

/** What one authoring session is driven over: the workspace tool calls run against, and the editor's own history. */
interface EditingSession {
  readonly workspace: AuthoringWorkspace;
  readonly history: BrainCommandHistory;
  /** The origins every change to the history was reported under, in order. */
  readonly origins: BrainEditOrigin[];
  /** The upper of the two rules the page opens with, marked in the editor and moved down one step. */
  readonly markedRule: BrainRuleDef;
  readonly markedSteps: MarkedRuleSteps;
}

/** A session over the fake target, standing an editor's working copy and history, with a rule marked. */
function editingSession(): EditingSession {
  const adapter = createTargetAdapter();
  const seed = createAuthoringWorkspace(adapter, "fake brain");
  const history = new BrainCommandHistory();
  const pageDef = seed.brainDef.pages().get(0) as BrainPageDef;
  while (pageDef.children().size() < 2) pageDef.appendNewRule();
  const markedRule = pageDef.children().get(0) as BrainRuleDef;
  const markedSteps = new MarkedRuleSteps(history);
  markedSteps.take(markedRule, "down");
  const origins: BrainEditOrigin[] = [];
  history.onChange((origin) => origins.push(origin));
  const workspaces = createEditedBrainWorkspaces({ environment: seed.environment, tileDocs: adapter.tileDocs() });
  workspaces.setEditedBrain({
    brainDef: seed.brainDef,
    history,
    reveal: () => {},
    takeKeyboard: () => true,
  });
  return { workspace: workspaces.workspaceFor(seed.brainDef.id()), history, origins, markedRule, markedSteps };
}

/** Resolves after `ms`. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** What the person may do to the marked rule while the batch replays: step it, Escape, or turn the page, which lets it go. */
const kMeanwhile: readonly { readonly name: string; readonly act: (session: EditingSession) => void }[] = [
  { name: "steps the marked rule", act: ({ markedRule, markedSteps }) => markedSteps.take(markedRule, "up") },
  { name: "presses Escape", act: ({ markedSteps }) => markedSteps.takeBack() },
  { name: "turns the page", act: ({ markedSteps }) => markedSteps.close() },
];

for (const { name, act } of kMeanwhile) {
  describe(`a tool's batch replaying as the person ${name}`, () => {
    /** The session once the batch has replayed, with `act` done part way through it. */
    async function replayed(): Promise<EditingSession> {
      const session = editingSession();
      const run = proposeEditBatch(session.workspace, { commands: kPageBuild });
      await pause(batchReplayStepMs);
      assert.equal(session.history.isBatchOpen(), true);
      act(session);
      const result = await run;
      assert.equal(result.ok, true, JSON.stringify(result));
      return session;
    }

    test("lands as one entry past the steps already taken, holding everything it built", async () => {
      const session = await replayed();

      assert.equal(session.history.undoDepth(), 2);
      const pages = readProject(session.workspace).pages;
      assert.equal(pages.length, 2);
      const added = pages[1]?.rules[0];
      assert.deepEqual(
        added?.when.map((tile) => tile.tileId),
        [tiles.sensor]
      );
      assert.deepEqual(
        added?.do.map((tile) => tile.tileId),
        [tiles.actuator]
      );
    });

    test("is taken back whole in one undo, which leaves the marked rule's steps", async () => {
      const session = await replayed();
      session.history.undo();

      const pages = readProject(session.workspace).pages;
      assert.equal(pages.length, 1);
      assert.equal(session.history.undoDepth(), 1);
      assert.equal(session.markedRule.canMoveUp(), true, "the rule stands where its step took it");
    });

    test("reports no change as the person's, so nothing reads as the person taking over", async () => {
      const session = await replayed();

      assert.equal(session.origins.length > 0, true);
      assert.deepEqual(
        session.origins.filter((origin) => origin !== EditOrigin.Tool),
        []
      );
    });
  });
}

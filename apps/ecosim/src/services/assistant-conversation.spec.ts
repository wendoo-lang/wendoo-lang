/**
 * Drives this app's own assistant composition -- its target's manifest, the
 * workspaces its editor holds, and the assistant over both -- through whole
 * turns whose model calls are written out. Reads the result out of the
 * conversation and out of the editor's document.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ruleIdAt } from "@wendoo/assistant-bridge/testing";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import { ScriptedTransport } from "@wendoo/assistant-harness/testing";
import { createAssistant, createEditedBrainWorkspaces } from "@wendoo/assistant-panel";
import { coreModule, createWendooEnvironment, List } from "@wendoo/core/app";
import type { BrainPageDef, BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainCommandHistory, BrainDef } from "@wendoo/core/brain/model";
import type { EditedBrain } from "@wendoo/ui";
import { createEcosimModule } from "@/brain/index";
import { TileIds } from "@/brain/tileids";
import { sourceTileDocContent } from "@/docs/source-tile-docs";
import { ecosimTargetFacts } from "./ecosim-target-facts";

/** The WHEN tiles a written turn authors: seeing a carnivore. */
const authoredWhenTiles = ["tile.sensor->sensor.see", `tile.modifier->${TileIds.Modifier.ActorKindCarnivore}`];

/** The DO tiles a written turn authors: fleeing what it sees. */
const authoredDoTiles = [
  "tile.actuator->actuator.move",
  `tile.modifier->${TileIds.Modifier.MovementAwayFrom}`,
  "tile.literal->struct:<ActorRef>->it",
];

/** One turn that looks at the catalog, authors the rule `ruleId` names, and finishes. */
function authoring(ruleId: string): readonly ScriptedCall[] {
  const placing = (id: string, side: string, tileIds: readonly string[]) => ({
    id,
    name: "propose_edit",
    input: { op: "placeTiles", ruleId, side, tileIds },
  });
  return [
    { toolCalls: [{ id: "look", name: "read_catalog", input: {} }] },
    { toolCalls: [placing("when", "when", authoredWhenTiles), placing("do", "do", authoredDoTiles)] },
    { text: ["It now runs from them."] },
  ];
}

/** The app's composition, with a model that plays `scripts`, one per conversation in the order they are begun. */
function appStand(scripts: (readonly ScriptedCall[])[]) {
  const environment = createWendooEnvironment({ modules: [coreModule(), createEcosimModule()] });
  const target = ecosimTargetFacts(sourceTileDocContent());
  const workspaces = createEditedBrainWorkspaces({ environment, tileDocs: target.tileDocs() });
  const assistant = createAssistant({
    providers: [
      {
        id: "written",
        displayName: "Written",
        cost: "none",
        load: () =>
          Promise.resolve({
            id: "written",
            displayName: "Written",
            guide: { body: { en: "" }, links: [] },
            access: { kind: "key", looksValid: () => true },
            check: () => Promise.resolve(),
            createTransport: () => new ScriptedTransport(scripts.shift() ?? []),
          }),
      },
    ],
    storage: {
      person: () => undefined,
      isShared: () => false,
      savesShared: () => false,
      hasStopped: () => false,
      load: () => ({ connection: { kind: "key", key: "written-key" }, remembered: true }),
      save: () => {},
      clear: () => {},
      loadChoice: () => "written",
      saveChoice: () => {},
      clearChoice: () => {},
      wasSpendingTold: () => false,
      noteSpendingTold: () => {},
      subscribe: () => () => {},
    },
    manifest: target.manifest(),
    workspace: workspaces.workspaceFor,
  });

  /** Open a working copy of a brain named `name`, as the editor does. */
  const openEditorOn = (name: string): EditedBrain => {
    const edited: EditedBrain = {
      brainDef: BrainDef.emptyBrainDef(environment.brainServices, name).workingCopy(
        List.from(environment.tileCatalogs())
      ),
      history: new BrainCommandHistory(),
      reveal: () => {},
      takeKeyboard: () => false,
    };
    workspaces.setEditedBrain(edited);
    return edited;
  };
  /** Ask for `text` about `edited` and wait for the turn to end. */
  const ask = async (edited: EditedBrain, text: string): Promise<void> => {
    const conversation = assistant.conversation(edited.brainDef.id());
    conversation.setDraft(text);
    conversation.send();
    while (conversation.getState().turns.some((turn) => !turn.ending)) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  return { ask, assistant, openEditorOn, workspaces };
}

/** The tile ids on `side` of the document's first rule. */
function ruleSideTileIds(brainDef: BrainDef, side: "when" | "do"): string[] {
  const page = brainDef.pages().get(0) as BrainPageDef;
  const rule = page.children().get(0) as BrainRuleDef;
  return (side === "when" ? rule.when() : rule.do())
    .tiles()
    .toArray()
    .map((tile) => tile.tileId);
}

describe("a turn over this app's composition", () => {
  test("lands its tiles in the editor's document as entries its own undo takes back", async () => {
    const scripts: (readonly ScriptedCall[])[] = [];
    const { ask, assistant, openEditorOn } = appStand(scripts);
    const edited = openEditorOn("Herbivore Brain");
    scripts.push(authoring(ruleIdAt(edited.brainDef, "0/0")));

    await ask(edited, "I want you to run away from carnivores");

    const [turn] = assistant.conversation(edited.brainDef.id()).getState().turns;
    assert.deepEqual(turn?.ending, { kind: "finished", message: "It now runs from them." });
    assert.deepEqual(turn?.changes?.rules, { added: 1, changed: 0, removed: 0 });
    assert.deepEqual(ruleSideTileIds(edited.brainDef, "when"), authoredWhenTiles);
    assert.deepEqual(ruleSideTileIds(edited.brainDef, "do"), authoredDoTiles);
    assert.equal(edited.history.undoDepth(), 2, "one entry per accepted proposal");
  });

  test("reaches the brain the editor holds, and each brain keeps its own conversation", async () => {
    const scripts: (readonly ScriptedCall[])[] = [];
    const { ask, assistant, openEditorOn } = appStand(scripts);
    const brains: EditedBrain[] = [];
    for (const name of ["Herbivore Brain", "Carnivore Brain"]) {
      const edited = openEditorOn(name);
      scripts.push(authoring(ruleIdAt(edited.brainDef, "0/0")));
      await ask(edited, name);
      brains.push(edited);
    }

    for (const { brainDef } of brains) {
      const { turns } = assistant.conversation(brainDef.id()).getState();
      assert.deepEqual(
        turns.map(({ request }) => request),
        [{ kind: "text", text: brainDef.name() }]
      );
      assert.deepEqual(ruleSideTileIds(brainDef, "when"), authoredWhenTiles);
    }
  });

  test("carries on with a brain's conversation once its editor is opened again", async () => {
    const { ask, assistant, openEditorOn, workspaces } = appStand([
      [{ text: ["Which one?"] }, { text: ["The red one."] }],
    ]);
    const edited = openEditorOn("Herbivore Brain");
    await ask(edited, "chase one");

    workspaces.setEditedBrain(undefined);
    workspaces.setEditedBrain(edited);
    await ask(edited, "the red one");

    const { turns } = assistant.conversation(edited.brainDef.id()).getState();
    assert.deepEqual(
      turns.map(({ ending }) => ending?.kind),
      ["finished", "finished"]
    );
  });
});
